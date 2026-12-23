import { NextRequest } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import {
  SCAN_SYSTEM_PROMPT,
  SCAN_PROMPT_VERSION,
  buildUserPrompt,
  computeOverallScore,
  ScanResult,
} from '@/lib/scanPrompt';
import { buildExtractionResilience } from '@/lib/extraction-resilience';
import { analyzeLegalRisk, enrichLegalRisk } from '@/lib/legal-risk';
import { resolveStudyAuth, buildStudyEnvelope } from '@/lib/study';
import { logScanLead } from '@/lib/supabase/scanLeads';
import { bumpScanFunnel, type FunnelEvent, type FunnelReason } from '@/lib/scanFunnel';
import { saveScanResult } from '@/lib/supabase/scanResults';
import { safeFetch, assertPublicTarget, EgressError } from '@/lib/egress';
import { claimPaidScan, findRecentScan } from '@/lib/scanBudget';

const SCAN_MODEL = 'claude-haiku-4-5-20251001';

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY!,
});

function encode(event: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(event) + '\n');
}

export async function POST(req: NextRequest) {
  // Check for internal token — Quinn calls include X-Internal-Token
  const internalToken = req.headers.get('x-internal-token');
  const isInternal =
    !!internalToken &&
    !!process.env.SCAN_INTERNAL_TOKEN &&
    internalToken === process.env.SCAN_INTERNAL_TOKEN;

  const stream = new ReadableStream({
    async start(controller) {
      // Funnel counters (A9): public scans only, counted once a valid URL is submitted. Study and
      // internal (Quinn) runs are never counted.
      let funnelOn = false;
      const funnel = async (event: FunnelEvent, reason: FunnelReason = 'none') => {
        if (!funnelOn) return;
        try { await bumpScanFunnel(event, reason); } catch { /* counting must never cost a scan */ }
      };
      try {
        const body = await req.json();
        const {
          url,
          email,
          ghl_contact_id,
          utm_source,
          utm_medium,
          utm_campaign,
          utm_content,
          utm_term,
        } = body;

        if (!url || typeof url !== 'string') {
          controller.enqueue(encode({ stage: 'error', message: 'url is required' }));
          controller.close();
          return;
        }

        // Study mode: identical analysis, zero production side effects.
        // Fail-closed — a study request with a missing/invalid token errors
        // rather than silently running with persistence.
        const studyAuth = resolveStudyAuth(
          body.study,
          req.headers.get('x-study-token'),
          process.env.STUDY_MODE_TOKEN,
        );
        if (studyAuth === 'rejected') {
          controller.enqueue(encode({ stage: 'error', message: 'Study mode unavailable.' }));
          controller.close();
          return;
        }
        const isStudy = studyAuth === 'authorized';

        // Normalize URL. An explicit non-web scheme is refused, not rewritten to https://.
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^https?:\/\//i.test(url)) {
          controller.enqueue(encode({ stage: 'error', message: 'Only http and https URLs can be scanned.' }));
          controller.close();
          return;
        }
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(url.startsWith('http') ? url : `https://${url}`);
        } catch {
          controller.enqueue(encode({ stage: 'error', message: 'Invalid URL' }));
          controller.close();
          return;
        }
        const normalizedUrl = parsedUrl.toString();
        funnelOn = !isInternal && !isStudy;
        await funnel('started');

        // Destination policy before anything else: refused URLs cost nothing.
        try {
          await assertPublicTarget(normalizedUrl);
        } catch (e) {
          await funnel('failed', 'blocked_target');
          controller.enqueue(encode({ stage: 'error', message: e instanceof EgressError ? e.message : 'Invalid URL' }));
          controller.close();
          return;
        }

        // Cost controls for anonymous scans (Quinn and study runs are exempt).
        if (!isInternal && !isStudy) {
          const recent = await findRecentScan(normalizedUrl);
          if (recent) {
            await funnel('reused');
            controller.enqueue(encode({
              stage: 'complete',
              data: { result: recent.result, url: normalizedUrl, scan_id: recent.scan_id },
            }));
            controller.close();
            return;
          }
        }

        // Stage 1 — fetching
        controller.enqueue(encode({ stage: 'fetching', message: 'Fetching page content...' }));

        let html = '';
        try {
          const fetchRes = await safeFetch(normalizedUrl, {
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; PrequireAEOScanner/1.0)',
              Accept: 'text/html,application/xhtml+xml',
            },
            timeoutMs: 10000,
            maxBytes: 2 * 1024 * 1024,
          });
          if (!fetchRes.ok) {
            await funnel('failed', 'fetch_http');
            controller.enqueue(encode({
              stage: 'error',
              message: `Could not fetch page (HTTP ${fetchRes.status}). The site may block bots.`,
            }));
            controller.close();
            return;
          }
          html = await fetchRes.text();
        } catch (e) {
          await funnel('failed', e instanceof EgressError ? 'blocked_target' : 'fetch_unreachable');
          controller.enqueue(encode({
            stage: 'error',
            message: e instanceof EgressError ? e.message : 'Could not reach the URL. Check it is publicly accessible.',
          }));
          controller.close();
          return;
        }

        // Paid-call ceiling: one atomic slot per model call (Quinn and study runs exempt).
        // Claimed only after the page fetched, so unreachable or refused sites cost nothing.
        if (!isInternal && !isStudy) {
          const budget = await claimPaidScan();
          if (!budget.ok) {
            console.error('[scan] paid scan refused by budget:', budget.reason);
            await funnel('failed', budget.reason === 'cap_reached' ? 'budget_cap' : 'budget_unavailable');
            controller.enqueue(encode({
              stage: 'error',
              message: budget.reason === 'cap_reached'
                ? 'We’ve reached today’s limit for free scans. Please try again tomorrow.'
                : 'Free scans are briefly unavailable. Please try again in a few minutes.',
            }));
            controller.close();
            return;
          }
        }

        // Stage 2 — analyzing
        controller.enqueue(encode({ stage: 'analyzing', message: 'Analyzing with Claude...' }));

        const response = await anthropic.messages.create({
          model: SCAN_MODEL,
          max_tokens: 8192,
          temperature: 0, // pin for scoring consistency — reduces run-to-run score variance
          system: SCAN_SYSTEM_PROMPT,
          messages: [
            {
              role: 'user',
              content: buildUserPrompt(normalizedUrl, html),
            },
          ],
        });

        const rawText =
          response.content.find((b) => b.type === 'text')?.text ?? '';

        // Stage 3 — scoring
        controller.enqueue(encode({ stage: 'scoring', message: 'Calculating AEO score...' }));

        let result: ScanResult;
        try {
          const cleaned = rawText
            .replace(/```json\s*/gi, '')
            .replace(/```\s*/g, '')
            .trim();
          result = JSON.parse(cleaned) as ScanResult;
          // Shape guard: the recompute below reads these three scores. A model
          // response that parses but lacks them is a failed analysis, not a
          // server error — surface it as such rather than throwing deeper in.
          for (const key of ['contentQuality', 'schemaMarkup', 'performance', 'accessibility'] as const) {
            if (typeof result?.categories?.[key]?.score !== 'number') {
              throw new Error(`missing categories.${key}.score`);
            }
          }
        } catch {
          console.error('[scan] JSON parse failed. stop_reason:', response.stop_reason, 'raw:', rawText.slice(0, 300));
          await funnel('failed', 'parse');
          controller.enqueue(encode({
            stage: 'error',
            message: 'Analysis failed to parse. Please try again.',
          }));
          controller.close();
          return;
        }

        // The model's overallScore is not trusted: it is recomputed from the
        // content/schema/performance mean. Accessibility signals (AI-judged from
        // static HTML) are reported as signals only: any number the model returns
        // is discarded and no accessibility score is stored (2026-11-11).
        result.categories.accessibility.score = null;
        result.overallScore = computeOverallScore(result.categories);
        result.scan_meta = {
          prompt_version: SCAN_PROMPT_VERSION,
          model: SCAN_MODEL,
          overall_score_basis: 'content_schema_performance_mean',
        };

        // Extraction Resilience — fully deterministic, no model call, computed
        // from the same HTML already fetched. Strictly non-fatal and reported
        // as an independent result: it never touches overallScore or any
        // existing category. A failure here must not cost the visitor a scan.
        try {
          result.extraction_resilience = buildExtractionResilience(normalizedUrl, html);
        } catch (resilienceErr) {
          console.error('[scan] extraction resilience failed (non-fatal):', resilienceErr);
        }

        // Legal-risk signals — deterministic, no model call, no score. Same
        // non-fatal rule as extraction resilience: a failure here must not
        // cost the visitor a scan or move overallScore.
        try {
          result.legal_risk = analyzeLegalRisk(html);
        } catch (legalErr) {
          console.error('[scan] legal-risk signals failed (non-fatal):', legalErr);
        }
        // Optional same-site pages, allowlisted form iframes, and a few policy
        // HEAD checks. GET and HEAD only, through the same egress guard. A
        // failure here keeps the single-page signals and does not move the score.
        if (result.legal_risk) {
          try {
            result.legal_risk = await enrichLegalRisk(html, normalizedUrl, (url, init) => safeFetch(url, {
              method: init.method,
              headers: {
                'User-Agent': 'Mozilla/5.0 (compatible; PrequireAEOScanner/1.0)',
                Accept: 'text/html,application/xhtml+xml',
              },
              timeoutMs: 10000,
              maxBytes: 2 * 1024 * 1024,
            }));
          } catch (enrichErr) {
            console.error('[scan] legal-risk extra fetches failed (non-fatal):', enrichErr);
          }
        }

        if (isStudy) {
          // No persistence, no lead, no email, no GHL linkage, no workflows.
          controller.enqueue(encode({
            stage: 'complete',
            data: {
              result,
              url: normalizedUrl,
              scan_id: null,
              study: buildStudyEnvelope(normalizedUrl, html, {
                prompt_version: SCAN_PROMPT_VERSION,
                model: SCAN_MODEL,
              }),
            },
          }));
          controller.close();
          return;
        }

        // Persist full result and get scan_id (non-blocking — missing table won't kill scan)
        let scanId: string | null = null;
        try {
          // email persists for public scans too (Sprint 2 A): it is the join key
          // that lets first-run project import find "the scan this account ran".
          // scan_results is deny-all RLS (service-role only), so this adds no
          // client-readable PII surface.
          scanId = await saveScanResult({
            url: normalizedUrl,
            overall_score: result.overallScore,
            result_json: result,
            email: email ?? null,
            source: isInternal ? 'quinn' : 'public',
            ghl_contact_id: isInternal ? (ghl_contact_id ?? null) : null,
          });
        } catch (persistErr) {
          console.error('[scan] saveScanResult failed (non-fatal):', persistErr);
        }

        // Log lead to scan_leads. Strictly non-fatal: a failure here must never
        // affect the scan response. Awaited so the outcome is observable at the
        // call site; logScanLead does not throw, and the catch is a backstop.
        try {
          const leadResult = await logScanLead({
            url: normalizedUrl,
            overall_score: result.overallScore,
            utm_source,
            utm_medium,
            utm_campaign,
            utm_content,
            utm_term,
          });
          if (!leadResult.ok) {
            console.error('[scan] lead logging failed (non-fatal), code:', leadResult.code);
          }
        } catch {
          console.error('[scan] lead logging threw (non-fatal)');
        }

        await funnel('completed');
        // Stage 4 — complete
        controller.enqueue(encode({
          stage: 'complete',
          data: {
            result,
            url: normalizedUrl,
            scan_id: scanId,
          },
        }));
        controller.close();
      } catch (err) {
        console.error('[scan API] caught error:', err);
        await funnel('failed', 'internal');
        controller.enqueue(encode({
          stage: 'error',
          message: 'Internal server error. Please try again.',
        }));
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Transfer-Encoding': 'chunked',
      'X-Accel-Buffering': 'no',
    },
  });
}

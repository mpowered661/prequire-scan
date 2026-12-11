// PR #9 evidence harness. NOT part of the test suite: the default vitest include
// (**/*.test.ts) does not match this file. It runs only through its own config:
//
//   PR9_SITE=https://example.com/ PR9_LABEL=after PR9_OUT=<dir> \
//     npx vitest run --config docs/evidence/pr9-five-site/harness.vitest.config.ts
//
// It calls the scanner's own buildReport() (the same call the
// /api/aeo-readiness-check route makes, include_seo_bots=false) once for one site.
// safeFetch is wrapped only to observe each response body (a clone); requests,
// headers, redirects and robots.txt handling are the scanner's own and unchanged.
//
// PR9_MODE=offline instead re-runs analyzeContentDelivery() of the checked-out
// commit over saved bodies in PR9_BODIES (no network).
import { it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const observed: { url: string; ua: string; status: number; bytes: number; sha256: string; markers: Record<string, boolean>; body: string }[] = [];

function markers(body: string) {
  const l = body.toLowerCase();
  return {
    jsd_passive_script: l.includes('/cdn-cgi/challenge-platform/scripts/jsd/'),
    orchestrate_path: l.includes('/cdn-cgi/challenge-platform/h/') && l.includes('/orchestrate/'),
    cf_chl: l.includes('_cf_chl'),
    just_a_moment: l.includes('just a moment'),
  };
}

vi.mock('@/lib/egress', async (orig) => {
  const mod = await orig<typeof import('@/lib/egress')>();
  return {
    ...mod,
    safeFetch: async (url: string, opts: { headers?: Record<string, string> }) => {
      const res = await mod.safeFetch(url as never, opts as never);
      const body = await res.clone().text();
      observed.push({
        url: String(url),
        ua: opts?.headers?.['User-Agent'] ?? '',
        status: res.status,
        bytes: Buffer.byteLength(body),
        sha256: crypto.createHash('sha256').update(body).digest('hex'),
        markers: markers(body),
        body,
      });
      return res;
    },
  };
});

const mode = process.env.PR9_MODE ?? 'live';

it(`pr9 ${mode}`, async () => {
  const out = process.env.PR9_OUT!;
  fs.mkdirSync(out, { recursive: true });

  if (mode === 'offline') {
    const { analyzeContentDelivery } = await import('@/lib/aeo-readiness/content-analyzer');
    const dir = process.env.PR9_BODIES!;
    const rows = fs.readdirSync(dir).filter((f) => f.endsWith('.html')).map((f) => {
      const body = fs.readFileSync(path.join(dir, f), 'utf8');
      const r = analyzeContentDelivery(body);
      return { file: f, markers: markers(body), status: r.status, js_challenge_detected: r.js_challenge_detected, challenge_indicators: r.challenge_indicators };
    });
    fs.writeFileSync(path.join(out, `offline-${process.env.PR9_LABEL}.json`), JSON.stringify(rows, null, 2));
    return;
  }

  const site = process.env.PR9_SITE!;
  const label = process.env.PR9_LABEL!;
  const { buildReport } = await import('@/lib/aeo-readiness/report-builder');
  const report = await buildReport(site, { include_seo_bots: false });
  const host = new URL(site).hostname;

  // Bodies go to a scratch directory (not the repo) for the offline cross-check.
  const bodyDir = path.join(out, 'bodies', `${host}-${label}`);
  fs.mkdirSync(bodyDir, { recursive: true });
  observed.forEach((o, i) => {
    const tag = (o.ua.match(/([A-Za-z-]+bot|[A-Za-z-]+-User|Bytespider|Chrome)\/?/i)?.[1] ?? 'ua').replace(/[^A-Za-z-]/g, '');
    fs.writeFileSync(path.join(bodyDir, `${String(i).padStart(2, '0')}-${tag}.html`), o.body);
  });

  const result = {
    site,
    label,
    tested_at: report.tested_at,
    registry_version: report.registry_version,
    aeo_readiness_score: report.aeo_readiness_score,
    summary: report.summary,
    crawlers: report.crawler_results.map((r) => ({
      crawler: r.crawler_name,
      overall_status: r.overall_status,
      blocker_layer: r.blocker_layer,
      blocker_detail: r.blocker_detail,
      http_status_code: r.tests.http_response.status_code,
      http_status: r.tests.http_response.status,
      waf_detected: r.tests.http_response.waf_detected,
      robots_txt: r.tests.robots_txt.status,
      content_delivery: r.tests.content_delivery.status,
      js_challenge_detected: r.tests.content_delivery.js_challenge_detected,
      challenge_indicators: r.tests.content_delivery.challenge_indicators,
      html_bytes: r.tests.content_delivery.html_bytes,
    })),
    fetches: observed.map(({ body: _b, ...o }) => o),
  };
  fs.writeFileSync(path.join(out, `${host}-${label}.json`), JSON.stringify(result, null, 2));
}, 180_000);

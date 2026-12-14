import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LegalRiskPanel } from '@/components/LegalRiskPanel';
import { analyzeLegalRisk, LEGAL_RISK_DISCLAIMER } from './analyze';
import { enrichLegalRisk } from './fetch-pages';
import { parseLegalRisk } from './guard';
import { applyLegalFixToQuinnContext, legalFixFinding } from './quinn';
import { isFetchableFormEmbedUrl } from './urls';
import { computeOverallScore, type ScanResult } from '@/lib/scanPrompt';
import { quinnContextFromScan } from '@/lib/quinnScanContext';
import type { LegalRiskSignal } from './types';

// Acceptance tests from the Dec 14 remediation spec. Numbers match that list.
// Test 13 is the vitest + tsc + next build commands, run outside this file.

const FORM_SRC = 'https://api.leadconnectorhq.com/widget/form/UdBW3iJr2yz9MAXOwNhP';

function page(body: string, head = ''): string {
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
}

function signal(html: string, id: LegalRiskSignal['id']): LegalRiskSignal {
  const found = analyzeLegalRisk(html).signals.find((item) => item.id === id);
  if (!found) throw new Error(`missing signal ${id}`);
  return found;
}

describe('legal-risk remediation acceptance', () => {
  it('1. flags a placeholder terms link inside a fetched LeadConnector form', async () => {
    const calls: { url: string; method: string }[] = [];
    const html = page(`
      <iframe src="${FORM_SRC}"></iframe>
      <iframe src="https://www.youtube.com/embed/dQw4w9wgxcq"></iframe>
      <a href="https://www.youtube.com/privacy">Privacy</a>
    `);
    const result = await enrichLegalRisk(html, 'https://brand.test/', async (url, init) => {
      calls.push({ url, method: init.method });
      if (init.method !== 'GET') throw new Error(`unexpected method ${init.method}`);
      if (url !== FORM_SRC) throw new Error(`unexpected fetch ${url}`);
      return {
        ok: true,
        status: 200,
        text: async () => '<html><body><form><a href="https://www.example.com">terms &amp; conditions</a></form></body></html>',
      };
    });

    expect(calls).toEqual([{ url: FORM_SRC, method: 'GET' }]);
    expect(calls.every((call) => call.method === 'GET' && isFetchableFormEmbedUrl(call.url))).toBe(true);
    const form = result.signals.find((item) => item.id === 'form_consent');
    expect(form?.status).toBe('warn');
    const hit = form?.evidence.find((item) => item.signal === 'form_placeholder_link');
    expect(hit?.snippet).toMatch(/LeadConnector/);
    expect(hit?.snippet.toLowerCase()).toMatch(/terms/);
    expect(hit?.source).toBe('https://www.example.com');
    expect(form?.detail.toLowerCase()).toMatch(/placeholder/);
    expect(JSON.stringify(result)).not.toMatch(/\b(illegal|violation|non-compliant)\b/i);
  });

  it('2. does not call an unread embedded form clear', () => {
    const html = page(`<iframe src="${FORM_SRC}" title="Lead form"></iframe>`);
    const form = signal(html, 'form_consent');
    expect(form.status).toBe('not_assessable');
    expect(form.status).not.toBe('pass');
    expect(form.detail.toLowerCase()).toMatch(/embedded form found, contents not checked/);
    expect(form.detail).not.toMatch(/no lead, contact, or email form was found/i);

    const scriptOnly = signal(
      page('<script src="https://link.msgsndr.com/js/form_embed.js"></script>'),
      'form_consent',
    );
    expect(scriptOnly.status).toBe('not_assessable');

    const video = signal(page('<iframe src="https://www.youtube.com/embed/abc"></iframe>'), 'form_consent');
    expect(video.status).toBe('pass');
  });

  it('3. names LeadConnector chat, Max chat, and Google Ads', () => {
    const lead = signal(
      page('<script src="https://widgets.leadconnectorhq.com/loader.js?ver=4.0.6" data-resources-url="https://widgets.leadconnectorhq.com/chat-widget/loader.js"></script>'),
      'trackers_and_consent',
    );
    expect(lead.evidence.map((item) => item.signal)).toContain('chat:leadconnector');
    expect(lead.evidence.find((item) => item.signal === 'chat:leadconnector')?.snippet).toMatch(/LeadConnector chat/);

    const max = signal(
      page('<script src="https://max.m-poweredmedia.com/widget.js"></script>'),
      'trackers_and_consent',
    );
    expect(max.evidence.map((item) => item.signal)).toContain('chat:max');

    const ads = signal(
      page('<script src="https://www.googletagmanager.com/gtag/js?id=AW-123456789"></script><iframe src="https://googleads.g.doubleclick.net/pagead/viewthroughconversion/1"></iframe>'),
      'trackers_and_consent',
    );
    expect(ads.evidence.map((item) => item.signal)).toContain('tracker:google_ads');
    expect(ads.evidence.map((item) => item.signal)).not.toContain('tracker:google_analytics');
  });

  it('4. warns when an opt-out link has no destination', () => {
    const html = page('<a href="javascript:void(0);">Do Not Sell or Share My Personal Information</a>');
    const trackers = signal(html, 'trackers_and_consent');
    expect(trackers.status).toBe('warn');
    expect(trackers.detail.toLowerCase()).toMatch(/opt-out link has no destination/);
    expect(trackers.evidence.map((item) => item.signal)).toContain('opt_out_no_destination');

    const kept = signal(
      page('<a href="javascript:void(0);" class="cky-banner-element">Do Not Sell or Share My Personal Information</a>'),
      'trackers_and_consent',
    );
    expect(kept.status).toBe('pass');
    expect(kept.detail.toLowerCase()).toMatch(/opens consent settings by script/);
    expect(kept.evidence.map((item) => item.signal)).toContain('opt_out');
  });

  it('5. counts a Cookies link to /privacy/#cookies as the cookie policy', () => {
    const policies = signal(page('<footer><a href="/privacy/#cookies">Cookies</a></footer>'), 'policy_links');
    expect(policies.evidence.map((item) => item.signal)).toContain('policy:cookie');
    expect(policies.evidence.find((item) => item.signal === 'policy:cookie')?.snippet).toBe('Cookies');
  });

  it('6. skips negated guarantees and still flags an unqualified one', () => {
    const negated = signal(page('<p>Citations are not guaranteed.</p>'), 'testimonials_and_superlatives');
    expect(negated.status).toBe('pass');
    expect(negated.evidence).toEqual([]);

    const question = signal(
      page('<p>Can you guarantee my brand gets cited by ChatGPT? No. Anyone who promises specific citations is guessing.</p>'),
      'testimonials_and_superlatives',
    );
    expect(question.evidence.map((item) => item.signal)).not.toContain('superlative:guaranteed');

    const claim = signal(page('<p>We can guarantee the infrastructure</p>'), 'testimonials_and_superlatives');
    expect(claim.status).toBe('warn');
    expect(claim.evidence.map((item) => item.signal)).toContain('superlative:guaranteed');
    expect(claim.evidence.find((item) => item.signal === 'superlative:guaranteed')?.snippet).toMatch(/guarantee the infrastructure/);

    const both = signal(
      page('<p>Citations are not guaranteed. We can guarantee the infrastructure.</p>'),
      'testimonials_and_superlatives',
    );
    expect(both.evidence.filter((item) => item.signal === 'superlative:guaranteed')).toHaveLength(1);
    expect(both.evidence[0]?.snippet).toMatch(/guarantee the infrastructure/);
  });

  it('7. quotes certified, proven, ADA-compliant, and WCAG compliant wording', () => {
    const html = page(`
      <p>We sell certified AEO audits.</p>
      <p>These are proven results.</p>
      <p>Ask about ADA-compliant website rebuilds.</p>
      <p>This page is WCAG 2.2 AA compliant today.</p>
    `);
    const claims = signal(html, 'testimonials_and_superlatives');
    expect(claims.status).toBe('warn');
    expect(claims.evidence.map((item) => item.signal).sort()).toEqual([
      'claim:ada_compliant',
      'claim:certified',
      'claim:proven',
      'claim:wcag_compliant',
    ]);
    const quote = (id: string) => claims.evidence.find((item) => item.signal === id)?.snippet ?? '';
    expect(quote('claim:certified')).toMatch(/certified AEO audits/);
    expect(quote('claim:proven')).toMatch(/proven results/);
    expect(quote('claim:ada_compliant')).toMatch(/ADA-compliant website rebuilds/);
    expect(quote('claim:wcag_compliant')).toMatch(/WCAG 2\.2 AA compliant/);
  });

  it('8. reads the Dec 14 m-poweredmedia.com homepage snapshot', () => {
    const html = readFileSync(path.join(__dirname, 'fixtures/mpm-home.html'), 'utf8');
    const result = analyzeLegalRisk(html);
    const trackers = result.signals.find((item) => item.id === 'trackers_and_consent')!;
    const policies = result.signals.find((item) => item.id === 'policy_links')!;
    const overlay = result.signals.find((item) => item.id === 'accessibility_overlay')!;
    const kinds = trackers.evidence.map((item) => item.signal);
    expect(kinds).toContain('tracker:google_analytics');
    expect(kinds).toContain('tracker:google_tag_manager');
    expect(kinds).toContain('cmp:cookieyes');
    expect(kinds).toContain('chat:leadconnector');
    expect(kinds).toContain('chat:max');
    expect(kinds).toContain('opt_out_no_destination');
    expect(trackers.detail.toLowerCase()).toMatch(/opt-out link has no destination/);
    expect(policies.detail).toMatch(/Not found: terms/);
    expect(overlay.status).toBe('pass');
    expect(result.signals.find((item) => item.id === 'testimonials_and_superlatives')?.evidence
      .some((item) => /ADA-compliant/i.test(item.snippet))).toBe(false);
    expect(result.disclaimer).toMatch(/not legal advice/i);
  });

  it('9. gives every warn and not-assessed signal a priority, a why, and a fix', () => {
    const fixtures = [
      page('<p>Hello</p>'),
      page('<script src="https://www.googletagmanager.com/gtag/js?id=G-ABC1234"></script>'),
      page('<form action="/contact"><input type="email" name="email"></form>'),
      page('<p>We are guaranteed the best.</p>'),
      page('<a href="javascript:void(0);">Do Not Sell or Share My Personal Information</a>'),
      page('<a href="https://example.com/privacy">Privacy policy</a>'),
      page('<script src="https://acsbapp.com/apps/app/dist/js/app.js"></script>'),
      page('<p>Left in the page: [et_pb_section][/et_pb_section]</p>'),
      page('<a href="/cart">Cart</a>'),
      page(`<iframe src="${FORM_SRC}"></iframe>`),
      readFileSync(path.join(__dirname, 'fixtures/mpm-home.html'), 'utf8'),
    ];
    for (const html of fixtures) {
      for (const item of analyzeLegalRisk(html).signals) {
        if (item.status === 'pass') {
          expect(item.fixes).toBeUndefined();
          continue;
        }
        expect(item.priority).toBeGreaterThanOrEqual(1);
        expect(item.priority).toBeLessThanOrEqual(9);
        expect(item.why && item.why.length).toBeGreaterThan(20);
        expect(item.fixes?.length).toBeGreaterThan(0);
        for (const fix of item.fixes ?? []) {
          expect(fix.steps_by_platform.wordpress.length).toBeGreaterThan(0);
          expect(fix.steps_by_platform.wix.length).toBeGreaterThan(0);
          expect(fix.steps_by_platform.squarespace.length).toBeGreaterThan(0);
          expect(fix.steps_by_platform.html.length).toBeGreaterThan(0);
          expect(fix.verify.trim().length).toBeGreaterThan(0);
        }
      }
    }

    expect(signal(page('<a href="javascript:void(0);">Do Not Sell</a>'), 'trackers_and_consent').priority).toBe(1);
    expect(signal(page('<p>No links</p>'), 'policy_links').priority).toBe(4);
    expect(signal(page('<p>certified results</p>'), 'testimonials_and_superlatives').priority).toBe(7);
    expect(signal(page('<p>No contact</p>'), 'business_contact').priority).toBe(8);
    expect(signal(page('<script src="https://acsbapp.com/apps/app/dist/js/app.js"></script>'), 'accessibility_overlay').priority).toBe(9);

    const shop = signal(page('<a href="/privacy">Privacy</a><a href="/cart">Cart</a>'), 'policy_links');
    expect(shop.status).toBe('warn');
    expect(shop.fixes?.some((fix) => fix.id === 'legal:missing_refund')).toBe(true);
    const noShop = signal(
      page('<a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/cookies">Cookies</a>'),
      'policy_links',
    );
    expect(noShop.detail).toMatch(/informational only/i);
    expect(noShop.fixes?.some((fix) => fix.id === 'legal:missing_refund')).not.toBe(true);
  });

  it('10. accepts the new fields and still rejects any score', () => {
    const result = analyzeLegalRisk(page('<p>We are guaranteed the best.</p><form action="/contact"><input type="email"></form>'));
    expect(result.signals.some((item) => item.priority && item.why && item.fixes?.length)).toBe(true);
    expect(parseLegalRisk(JSON.parse(JSON.stringify(result)))).toEqual(result);

    const stored = {
      disclaimer: LEGAL_RISK_DISCLAIMER,
      meta: { engine_version: '2026-12', method: 'static_html_pattern_match' as const },
      signals: [
        { id: 'policy_links', label: 'Policy links', status: 'warn' as const, detail: 'Not found: privacy policy.', evidence: [] },
        { id: 'trackers_and_consent', label: 'Trackers', status: 'pass' as const, detail: 'None found.', evidence: [] },
        { id: 'form_consent', label: 'Forms', status: 'pass' as const, detail: 'No form.', evidence: [] },
        { id: 'business_contact', label: 'Contact', status: 'pass' as const, detail: 'Found a contact link.', evidence: [] },
        { id: 'testimonials_and_superlatives', label: 'Claims', status: 'pass' as const, detail: 'None found.', evidence: [] },
      ],
    };
    expect(parseLegalRisk(stored)).toEqual(stored);

    expect(parseLegalRisk({ ...result, score: 80 })).toBeNull();
    expect(parseLegalRisk({ ...result, signals: result.signals.map((item, index) => index === 0 ? { ...item, score: 1 } : item) })).toBeNull();
    expect(parseLegalRisk({
      ...result,
      signals: result.signals.map((item, index) => index === 0 ? { ...item, evidence: [{ signal: 'x', snippet: 'y', source: null, score: 1 }] } : item),
    })).toBeNull();
    const withFixScore = JSON.parse(JSON.stringify(result)) as { signals: { fixes?: { score?: number }[] }[] };
    const warn = withFixScore.signals.find((item) => item.fixes?.length);
    expect(warn?.fixes?.[0]).toBeTruthy();
    warn!.fixes![0].score = 9;
    expect(parseLegalRisk(withFixScore)).toBeNull();
  });

  it('11. does not pass legal-risk evidence, emails, or phone numbers to Quinn', () => {
    const risky = analyzeLegalRisk(page(`
      <a href="mailto:owner@acme.test">owner@acme.test</a>
      <p>Call (555) 123-0000. We are guaranteed the best in the world.</p>
      <p>Visit 123 Main Street for certified results.</p>
    `));
    const scan: ScanResult = {
      overallScore: 41,
      summary: 'Citation summary.',
      categories: {
        contentQuality: { score: 80, checks: [], recommendations: ['Answer the query'] },
        schemaMarkup: { score: 20, checks: [], recommendations: ['Add FAQ schema'] },
        performance: { score: 100, checks: [], recommendations: [] },
        accessibility: { score: null, checks: [], recommendations: [] },
      },
      legal_risk: risky,
    };
    const packed = JSON.stringify(quinnContextFromScan('https://brand.test/contact?ref=1', scan));
    expect(packed).not.toMatch(/owner@acme|123-0000|123 Main Street|guaranteed|best in the world|certified results/i);
    expect(packed).not.toMatch(/policy:|form_placeholder|opt_out_no_destination/);

    const fix = risky.signals.flatMap((item) => item.fixes ?? []).find((item) => item.id.startsWith('legal:'));
    expect(fix).toBeTruthy();
    const finding = legalFixFinding(fix!.id, fix!.title);
    expect(finding?.title).toContain(fix!.id);
    expect(finding?.title).toContain(fix!.title);
    const quinn = applyLegalFixToQuinnContext(
      { url: 'https://brand.test', domain: 'brand.test', score: 41, findings: [{ title: 'Grade: gaps' }] },
      fix!.id,
      fix!.title,
    );
    const quinnPacked = JSON.stringify(quinn);
    expect(quinn?.findings).toEqual([{ title: `${fix!.id}: ${fix!.title}` }]);
    expect(quinnPacked).not.toMatch(/owner@acme|123-0000|123 Main|guaranteed|best in the world|certified/);
    expect(quinn).not.toHaveProperty('score');
    for (const item of risky.signals.flatMap((entry) => entry.evidence)) {
      if (item.snippet.length > 12) expect(quinnPacked).not.toContain(item.snippet);
    }
  });

  it('12. renders How to fix for review signals only, and still shows the disclaimer', () => {
    const result = analyzeLegalRisk(page(`
      <a href="/privacy">Privacy</a>
      <p>We are guaranteed the best in the world.</p>
      <form action="/contact"><input type="email" name="email"></form>
      <p>Write owner@acme.test or call (555) 123-0000.</p>
    `));
    const html = renderToStaticMarkup(<LegalRiskPanel result={result} />);
    expect(html).toContain('not legal advice');
    expect(html).toContain('How to fix this');
    expect(html).toContain('Fix list');
    expect(html).toContain('Fix this for me');
    expect(html).toContain('Check your fix.');
    expect(html).toContain('WordPress');
    expect(html).toContain('Wix');
    expect(html).toContain('Squarespace');
    expect(html).toContain('HTML');

    const block = (id: string) => {
      const token = `id="legal-signal-${id}"`;
      const start = html.indexOf(token);
      const next = html.indexOf('id="legal-signal-', start + token.length);
      return html.slice(start, next === -1 ? undefined : next);
    };
    const warned = result.signals.filter((item) => item.status === 'warn').map((item) => item.id);
    const clear = result.signals.filter((item) => item.status === 'pass').map((item) => item.id);
    expect(warned.length).toBeGreaterThan(0);
    expect(clear.length).toBeGreaterThan(0);
    for (const id of warned) expect(block(id)).toContain('How to fix this');
    for (const id of clear) expect(block(id)).not.toContain('How to fix this');

    const titles = [...html.matchAll(/data-legal-fix-title="([^"]*)"/g)].map((match) => match[1]);
    const ids = [...html.matchAll(/data-legal-fix-id="([^"]*)"/g)].map((match) => match[1]);
    expect(titles.length).toBeGreaterThan(0);
    expect(ids.every((id) => id.startsWith('legal:'))).toBe(true);
    for (const title of titles) {
      expect(title).not.toMatch(/@|123-0000|owner@acme/);
      expect(title).not.toMatch(/guaranteed|best in the world/);
    }

    const stored = {
      disclaimer: LEGAL_RISK_DISCLAIMER,
      meta: { engine_version: '2026-12', method: 'static_html_pattern_match' },
      signals: result.signals.map((item) => ({
        id: item.id,
        label: item.label,
        status: item.status,
        detail: item.detail,
        evidence: item.evidence.map(({ signal: evidenceSignal, snippet, source }) => ({ signal: evidenceSignal, snippet, source })),
      })),
    };
    const oldHtml = renderToStaticMarkup(<LegalRiskPanel result={stored} />);
    expect(oldHtml).toContain('not legal advice');
    expect(oldHtml).toContain('Website Legal-Risk Signals (static HTML)');
    expect(oldHtml).not.toContain('How to fix this');
    expect(oldHtml).not.toContain('Fix this for me');
  });

  it('14. does not change overallScore or computeOverallScore', () => {
    const categories: ScanResult['categories'] = {
      contentQuality: { score: 90, checks: [], recommendations: [] },
      schemaMarkup: { score: 60, checks: [], recommendations: [] },
      performance: { score: 30, checks: [], recommendations: [] },
      accessibility: { score: null, checks: [], recommendations: [] },
    };
    expect(computeOverallScore(categories)).toBe(60);
    expect(computeOverallScore.toString()).not.toMatch(/legal_risk|legal-risk/);
    const result = analyzeLegalRisk(page('<p>guaranteed</p>'));
    expect(result).not.toHaveProperty('overallScore');
    expect(result).not.toHaveProperty('score');
    expect(JSON.stringify(result)).not.toMatch(/"score"/);
  });
});

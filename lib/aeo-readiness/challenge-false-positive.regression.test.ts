// Prospect-safety regression: a browser challenge must be evidenced by the
// response BEING an interstitial, not by the page merely containing
// challenge-related assets.
//
// Origin: the Wrenne pilot (2026-09-25). wrennefinancial.com served BYTE-IDENTICAL
// 206,193-byte pages to Chrome and to GPTBot's user agent, both carrying the real
// content. The detector matched Cloudflare's injected `challenge-platform` script
// reference, marked 12 of 14 crawlers undeterminable, and raised
// "Browser challenge served to AI crawler user-agents" as the #1 high-priority
// fix. Trusting it would have put a false claim in prospect-facing outreach.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { analyzeContentDelivery } from './content-analyzer';
import { generateFixes } from './fix-library';
import type { CrawlerResult, DetectedStack } from './types';

function fixture(name: string): string {
  return readFileSync(
    resolve(process.cwd(), 'lib/aeo-readiness/__fixtures__', name),
    'utf8',
  );
}

describe('challenge detection requires interstitial evidence', () => {
  it('A: a real page carrying Cloudflare challenge assets is NOT a challenge', () => {
    const r = analyzeContentDelivery(fixture('real-page-with-challenge-assets.html'));
    expect(r.content_appears_rendered).toBe(true);
    expect(r.js_challenge_detected).toBe(false);
    expect(r.status).not.toBe('js_challenge');
    // The reported evidence must not contradict the verdict.
    expect(r.challenge_indicators).toEqual([]);
  });

  it('B: a genuine interstitial IS still a challenge', () => {
    const r = analyzeContentDelivery(fixture('cloudflare-challenge.html'));
    expect(r.js_challenge_detected).toBe(true);
    expect(r.status).toBe('js_challenge');
    expect(r.challenge_indicators.length).toBeGreaterThan(0);
  });

  it('B2: challenge assets with NO real content still count as a challenge', () => {
    // Guards against the fix being over-applied: a stripped challenge shell that
    // carries only the asset reference must not be waved through.
    const shell =
      '<!doctype html><html><head><title>Attention Required</title></head>' +
      '<body><div id="cf-wrapper">' +
      '<script src="/cdn-cgi/challenge-platform/h/b/orchestrate/jsch/v1"></script>' +
      '</div></body></html>';
    const r = analyzeContentDelivery(shell);
    expect(r.content_appears_rendered).toBe(false);
    expect(r.js_challenge_detected).toBe(true);
    expect(r.status).toBe('js_challenge');
  });

  it('C: a normal page with no challenge artifacts is NOT a challenge', () => {
    const r = analyzeContentDelivery(fixture('good-article.html'));
    expect(r.js_challenge_detected).toBe(false);
    expect(r.status).not.toBe('js_challenge');
    expect(r.challenge_indicators).toEqual([]);
  });

  it('D: a markup-heavy page that DOES serve its text is not "client-side rendered"', () => {
    // Second instance of the same defect class, found during acceptance: after the
    // challenge fix the Wrenne response fell through to the ratio branch and was
    // reported as "Content invisible to AI crawlers". The page is server-rendered;
    // it just carries 200KB of builder markup around ~4KB of copy.
    const r = analyzeContentDelivery(fixture('real-page-with-challenge-assets.html'));
    expect(r.content_appears_rendered).toBe(true);
    expect(r.status).not.toBe('client_side_rendered');
    expect(r.status).toBe('ok');
  });

  it('D2: a genuine empty shell IS still client-side rendered', () => {
    const shell =
      '<!doctype html><html><head><title>App</title></head><body>' +
      '<div id="root"></div><script src="/static/js/main.js"></script>' +
      '</body></html>' + ' '.repeat(4000);
    const r = analyzeContentDelivery(shell);
    expect(r.content_appears_rendered).toBe(false);
    expect(r.status).toBe('client_side_rendered');
  });

  it('the false high-priority crawler fix is not emitted for case A', () => {
    const content = analyzeContentDelivery(
      fixture('real-page-with-challenge-assets.html'));
    const results: CrawlerResult[] = [{
      crawler_name: 'GPTBot',
      user_agent: 'GPTBot/1.2',
      purpose: 'training',
      overall_status: 'accessible',
      blocker_layer: null,
      blocker_detail: '',
      tests: {
        robots_txt: { status: 'allowed', matched_rule: null, details: 'permitted' },
        http_response: {
          status_code: 200, response_time_ms: 120, server: 'cloudflare',
          waf_detected: 'Cloudflare', status: 'ok',
        },
        content_delivery: content,
        meta_tags: {
          robots_directive: null, has_noindex: false, has_nofollow: false,
          status: 'ok',
        },
        cloaking: { detected: false, details: '', status: 'ok' },
      },
    } as unknown as CrawlerResult];
    const stack: DetectedStack = {
      web_server: 'cloudflare', cdn: null, waf: 'Cloudflare',
      cms: 'WordPress', cms_theme: null,
    } as unknown as DetectedStack;

    const issues = generateFixes(results, stack).map((f) => f.issue);
    expect(issues).not.toContain(
      'Browser challenge served to AI crawler user-agents (undeterminable)');
  });
});

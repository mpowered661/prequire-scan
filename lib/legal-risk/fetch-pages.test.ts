import { describe, expect, it } from 'vitest';
import { crawlHrefsFromHtml, CRAWL_PAGE_LIMIT, enrichLegalRisk, POLICY_HEAD_LIMIT } from './fetch-pages';
import type { LegalFetch } from './fetch-pages';

function page(body: string): string {
  return `<!doctype html><html><body>${body}</body></html>`;
}

describe('optional same-site crawl', () => {
  it('prefers contact, privacy, terms, and form pages and stops at five', () => {
    const html = page(`
      <a href="/aeo/">AEO</a>
      <a href="/builds/">Builds</a>
      <a href="https://prequire.ai">Off site</a>
      <a href="/contact/">Contact</a>
      <a href="/privacy-policy/">Privacy</a>
      <a href="/terms/">Terms</a>
      <a href="/blog/">Blog</a>
      <a href="/feed/">Feed</a>
      <a href="javascript:void(0);">Do Not Sell</a>
    `);
    const links = crawlHrefsFromHtml(html, 'https://brand.test/');
    expect(links.length).toBeLessThanOrEqual(CRAWL_PAGE_LIMIT);
    expect(links.slice(0, 4)).toEqual([
      'https://brand.test/contact/',
      'https://brand.test/privacy-policy/',
      'https://brand.test/terms/',
      'https://brand.test/builds/',
    ]);
    expect(links).toContain('https://brand.test/aeo/');
    expect(links.some((href) => href.includes('prequire.ai') || href.includes('/feed'))).toBe(false);
  });

  it('reads a claim on a crawled page and flags a policy link that 404s', async () => {
    const calls: { url: string; method: string }[] = [];
    const html = page(`
      <a href="/privacy">Privacy</a>
      <a href="/aeo/">AEO</a>
      <a href="https://www.youtube.com/watch?v=abc">Video</a>
    `);
    const fetchImpl: LegalFetch = async (url, init) => {
      calls.push({ url, method: init.method });
      if (init.method !== 'GET' && init.method !== 'HEAD') throw new Error(init.method);
      if (!url.startsWith('https://brand.test/')) throw new Error(url);
      if (url.includes('/privacy')) return { ok: false, status: 404, text: async () => 'missing' };
      return {
        ok: true,
        status: 200,
        text: async () => page('<p>We can guarantee the infrastructure that maximizes your odds.</p>'),
      };
    };
    const result = await enrichLegalRisk(html, 'https://brand.test/', fetchImpl);
    const claims = result.signals.find((item) => item.id === 'testimonials_and_superlatives');
    const hit = claims?.evidence.find((item) => item.signal === 'superlative:guaranteed');
    expect(hit?.snippet).toMatch(/guarantee the infrastructure/);
    expect(hit?.page_url).toBe('https://brand.test/aeo/');
    const policies = result.signals.find((item) => item.id === 'policy_links');
    expect(policies?.status).toBe('warn');
    expect(policies?.evidence.some((item) => item.signal === 'policy:privacy')).toBe(false);
    expect(policies?.detail.toLowerCase()).toMatch(/placeholder or broken|not found: privacy/);
    expect(calls.filter((call) => call.method === 'HEAD').length).toBeLessThanOrEqual(POLICY_HEAD_LIMIT);
    expect(calls.every((call) => call.method === 'GET' || call.method === 'HEAD')).toBe(true);
    expect(calls.some((call) => call.url.includes('youtube'))).toBe(false);
  });
});

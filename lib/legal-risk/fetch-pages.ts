import { attr, findAll, normalizedText, parseHtml } from '@/lib/extraction-resilience/dom';
import { analyzeLegalRisk, policyHrefsFromHtml } from './analyze';
import type { LegalRiskResult } from './types';
import { canonicalUrl, classifyFormEmbed } from './urls';

// Optional extra reads for one scan: same-site pages linked from the submitted
// URL, allowlisted form iframes, and a few policy HEAD checks. GET and HEAD
// only. Callers pass the egress-guarded fetcher; this module does not open a
// socket itself.

export const CRAWL_PAGE_LIMIT = 5;
export const POLICY_HEAD_LIMIT = 4;
export const FORM_FETCH_LIMIT = 4;

export interface LegalFetchResponse {
  ok: boolean;
  status: number;
  text(): Promise<string>;
}

export type LegalFetch = (url: string, init: { method: 'GET' | 'HEAD' }) => Promise<LegalFetchResponse>;

const SKIP_EXT = /\.(?:pdf|jpe?g|png|gif|webp|svg|css|js|xml|zip|mp4|mp3|ico|woff2?)(?:$|\?)/i;
const SKIP_PATH = /^\/(?:wp-json|wp-admin|wp-content|wp-includes|feed|comments|cdn-cgi)(?:\/|$)/i;

/** Contact, privacy, terms, and form-like links first, then other same-site pages, up to 5. */
export function crawlHrefsFromHtml(html: string, pageUrl: string): string[] {
  let base: URL;
  try {
    base = new URL(pageUrl);
  } catch {
    return [];
  }
  const root = parseHtml(html);
  const ranked: { href: string; score: number; order: number }[] = [];
  const seen = new Set<string>();
  let order = 0;
  for (const anchor of findAll(root, 'a')) {
    const href = attr(anchor, 'href') ?? '';
    if (!href || /^(javascript|mailto|tel|data):/i.test(href.trim())) continue;
    let url: URL;
    try {
      url = new URL(href, base);
    } catch {
      continue;
    }
    if (url.origin !== base.origin || (url.protocol !== 'http:' && url.protocol !== 'https:')) continue;
    if (SKIP_EXT.test(url.pathname) || SKIP_PATH.test(url.pathname)) continue;
    const home = base.pathname.replace(/\/+$/, '') || '/';
    const here = url.pathname.replace(/\/+$/, '') || '/';
    if (here === home) continue;
    const key = `${url.origin}${here}`.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const blob = `${here.toLowerCase()} ${normalizedText(anchor).toLowerCase()}`;
    let score = 10;
    if (/contact/.test(blob)) score = 50;
    else if (/privacy/.test(blob)) score = 40;
    else if (/\bterms\b|\btos\b/.test(blob)) score = 40;
    else if (/build|quote|demo|signup|sign-up|apply|form/.test(blob)) score = 30;
    else if (/refund|returns/.test(blob)) score = 20;
    ranked.push({ href: `${url.origin}${url.pathname}`, score, order: order++ });
  }
  ranked.sort((a, b) => b.score - a.score || a.order - b.order);
  return ranked.slice(0, CRAWL_PAGE_LIMIT).map((item) => item.href);
}

function fragment(html: string): string {
  return html
    .replace(/<!doctype[^>]*>/gi, '')
    .replace(/<\/?html\b[^>]*>/gi, '')
    .replace(/<\/?head\b[^>]*>/gi, '')
    .replace(/<\/?body\b[^>]*>/gi, '');
}

function looksLikeHtml(body: string): boolean {
  return /<[a-z!]/i.test(body);
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function collectIframeSrcs(html: string, pageUrl: string): string[] {
  const root = parseHtml(html);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const iframe of findAll(root, 'iframe')) {
    const src = attr(iframe, 'src');
    if (!src) continue;
    let abs: string;
    try {
      abs = new URL(src, pageUrl).href;
    } catch {
      continue;
    }
    if (classifyFormEmbed(abs)?.fetchable !== true || seen.has(abs)) continue;
    seen.add(abs);
    out.push(abs);
  }
  return out;
}

function inlineIframes(html: string, embeds: Map<string, { provider: string; html: string }>, pageUrl: string): string {
  return html.replace(/<iframe\b([^>]*?)(?:\/>|>[\s\S]*?<\/iframe>)/gi, (full, attrs: string) => {
    const srcMatch = /(?:^|\s)src\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const src = srcMatch?.[1] || srcMatch?.[2] || srcMatch?.[3] || '';
    if (!src) return full;
    let abs: string;
    try {
      abs = new URL(src, pageUrl).href;
    } catch {
      return full;
    }
    const hit = embeds.get(abs);
    if (!hit) return full;
    return `<div data-legal-embed="${hit.provider} form">${fragment(hit.html)}</div>`;
  });
}

/**
 * Re-read the submitted page plus up to 5 same-site links, allowlisted form
 * iframes, and up to 4 policy HEAD checks. Failures are skipped. The returned
 * result is still static HTML signals, not a legal determination.
 */
export async function enrichLegalRisk(html: string, pageUrl: string, fetchImpl: LegalFetch): Promise<LegalRiskResult> {
  const pages: { url: string; html: string }[] = [{ url: pageUrl, html }];
  const fetchedStatus = new Map<string, number>();

  for (const link of crawlHrefsFromHtml(html, pageUrl)) {
    try {
      const res = await fetchImpl(link, { method: 'GET' });
      fetchedStatus.set(canonicalUrl(link), res.status);
      if (!res.ok) continue;
      const body = await res.text();
      if (!looksLikeHtml(body)) continue;
      pages.push({ url: link, html: body });
    } catch {
      // One missed page must not drop the signals from the page already fetched.
    }
  }

  const iframeSrcs: string[] = [];
  const seenIframe = new Set<string>();
  for (const page of pages) {
    for (const src of collectIframeSrcs(page.html, page.url)) {
      if (seenIframe.has(src)) continue;
      seenIframe.add(src);
      iframeSrcs.push(src);
      if (iframeSrcs.length >= FORM_FETCH_LIMIT) break;
    }
    if (iframeSrcs.length >= FORM_FETCH_LIMIT) break;
  }

  const embeds = new Map<string, { provider: string; html: string }>();
  for (const src of iframeSrcs) {
    const kind = classifyFormEmbed(src);
    if (!kind?.fetchable) continue;
    try {
      const res = await fetchImpl(src, { method: 'GET' });
      if (!res.ok) continue;
      const body = await res.text();
      if (!looksLikeHtml(body)) continue;
      embeds.set(src, { provider: kind.provider, html: body });
    } catch {
      // Leave the iframe in the HTML so the form stays "not checked".
    }
  }

  const dead: string[] = [];
  for (const href of policyHrefsFromHtml(html, pageUrl)) {
    if (fetchedStatus.has(canonicalUrl(href))) continue;
    if (dead.length >= POLICY_HEAD_LIMIT) break;
    try {
      const res = await fetchImpl(href, { method: 'HEAD' });
      if (res.status >= 400) dead.push(href);
    } catch {
      // Unreachable is not the same as an HTTP error from the site.
    }
  }
  for (const [url, status] of fetchedStatus) {
    if (status >= 400) dead.push(url);
  }

  const sections = pages.map((page) => {
    const inlined = inlineIframes(page.html, embeds, page.url);
    return `<section data-legal-page="${escapeAttr(page.url)}">${fragment(inlined)}</section>`;
  });
  return analyzeLegalRisk(`<!doctype html><html><body>${sections.join('\n')}</body></html>`, {
    pageUrl,
    deadPolicyUrls: dead,
  });
}

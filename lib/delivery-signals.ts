// Page delivery signals (scoring v2, 2026-11). Deterministic facts read from the one fetch the
// scanner already makes: the raw HTML (before scripts are stripped for the model) and the
// response headers. Reported as signals with counts, never scored, and not a speed measurement.
export const DELIVERY_SIGNALS_VERSION = '2026-11-v1';

// What one fetch of the HTML cannot tell us. Shown as "not assessed", never as a failure.
export const NOT_ASSESSED_DELIVERY = [
  'Real loading speed (Core Web Vitals: LCP, INP, CLS)',
  'Server response time',
  'Mobile versus desktop behaviour',
  'Script work after the page loads',
  'Caching and CDN behaviour on repeat visits',
] as const;

export interface DeliverySignals {
  version: string;
  html_bytes: number; // decoded HTML size
  compression: string; // content-encoding as served, or 'none'
  cache_control: string | null; // header value; null when absent
  render_blocking_stylesheets: number;
  render_blocking_scripts: number;
  images_total: number;
  images_missing_dimensions: number;
  images_lazy: number;
  web_fonts: boolean;
  font_display_swap: boolean | null; // null when the page loads no web fonts
  connection_hints: number; // preconnect + dns-prefetch
  not_assessed: readonly string[];
}

// Tag text with quoted attribute values blanked, so names inside URLs never match.
const bare = (tag: string) => tag.replace(/"[^"]*"|'[^']*'/g, '""');
const hasAttr = (tag: string, name: string) => new RegExp(`\\s${name}(\\s|=|/?>)`, 'i').test(bare(tag));
const attr = (tag: string, name: string) =>
  (tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')) ?? []).slice(2).find((v) => v !== undefined) ?? '';

export function buildDeliverySignals(html: string, headers: { get(name: string): string | null }): DeliverySignals {
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? html.split(/<body\b/i)[0];

  const links = head.match(/<link\b[^>]*>/gi) ?? [];
  const rel = (l: string) => attr(l, 'rel').toLowerCase().split(/\s+/);
  const blockingCss = links.filter((l) => rel(l).includes('stylesheet')
    && !/^print$/i.test(attr(l, 'media').trim()) && !hasAttr(l, 'onload') && !hasAttr(l, 'disabled'));
  const scripts = head.match(/<script\b[^>]*>/gi) ?? [];
  const blockingJs = scripts.filter((s) => hasAttr(s, 'src') && !hasAttr(s, 'async') && !hasAttr(s, 'defer')
    && attr(s, 'type').toLowerCase() !== 'module');
  const hints = links.filter((l) => rel(l).some((r) => r === 'preconnect' || r === 'dns-prefetch'));

  const imgs = html.match(/<img\b[^>]*>/gi) ?? [];
  const webFonts = /fonts\.googleapis\.com|fonts\.bunny\.net|use\.typekit\.net|@font-face/i.test(html);

  return {
    version: DELIVERY_SIGNALS_VERSION,
    html_bytes: Buffer.byteLength(html, 'utf8'),
    compression: (headers.get('content-encoding') ?? '').trim().toLowerCase() || 'none',
    cache_control: headers.get('cache-control')?.trim() || null,
    render_blocking_stylesheets: blockingCss.length,
    render_blocking_scripts: blockingJs.length,
    images_total: imgs.length,
    images_missing_dimensions: imgs.filter((i) => !(hasAttr(i, 'width') && hasAttr(i, 'height'))).length,
    images_lazy: imgs.filter((i) => attr(i, 'loading').toLowerCase() === 'lazy').length,
    web_fonts: webFonts,
    font_display_swap: webFonts ? /display=(swap|optional|fallback)|font-display\s*:\s*(swap|optional|fallback)/i.test(html) : null,
    connection_hints: hints.length,
    not_assessed: NOT_ASSESSED_DELIVERY,
  };
}

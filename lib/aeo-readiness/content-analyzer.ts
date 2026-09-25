import type {
  ContentDeliveryResult,
  MetaTagsResult,
  CloakingResult,
} from './types';

// Strings that only an interstitial serves. Their presence is evidence that the
// response IS the challenge page rather than the site.
const INTERSTITIAL_INDICATORS = [
  'checking your browser',
  'cf-browser-verification',
  'just a moment',
  '_cf_chl',
] as const;

// Strings a NORMAL page can legitimately contain. Cloudflare injects a
// /cdn-cgi/challenge-platform/ script reference into ordinary pages when bot
// management is enabled, 'ray id' appears in footers and error templates, and
// the javascript-required phrases are routine <noscript> fallbacks. On their own
// these evidence challenge-related ASSETS, not a challenge RESPONSE.
const CHALLENGE_ASSET_INDICATORS = [
  'challenge-platform',
  'ray id',
  'javascript is required',
  'please enable javascript',
] as const;

// Exported so the Extraction Resilience EXTRACT_B path can reuse this exact
// flattening rather than reimplementing a second lossy extractor. Behavior is
// unchanged for existing callers.
export function stripHtml(html: string): string {
  return html
    .replace(/<style[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectJsChallenge(
  body: string,
  contentPresent: boolean,
): { detected: boolean; indicators: string[] } {
  const lower = body.toLowerCase();
  const interstitial = INTERSTITIAL_INDICATORS.filter((i) => lower.includes(i));
  const assets = CHALLENGE_ASSET_INDICATORS.filter((i) => lower.includes(i));

  // Interstitial-specific text is sufficient on its own. Challenge assets alone
  // count only when the response does NOT deliver the site's real content --
  // otherwise a page that merely loads Cloudflare's script is reported as a
  // challenge, which is what produced a false prospect-facing finding.
  const detected =
    interstitial.length > 0 || (assets.length > 0 && !contentPresent);

  // Indicators are reported only when they support the verdict, so the evidence
  // shown to a reader never contradicts the conclusion drawn from it.
  return {
    detected,
    indicators: detected ? [...interstitial, ...assets] : [],
  };
}

function detectContentPresence(body: string): boolean {
  const hasArticle = /<article[\s>]/i.test(body);
  const hasMain = /<main[\s>]/i.test(body);
  const hasH1 = /<h1[\s>]/i.test(body);

  const pMatches = [...body.matchAll(/<p[^>]*>([\s\S]*?)<\/p>/gi)];
  const substantialParagraphs = pMatches.filter(
    (m) => stripHtml(m[1]).length > 20,
  ).length;

  return hasArticle || hasMain || hasH1 || substantialParagraphs >= 3;
}

export function analyzeContentDelivery(body: string): ContentDeliveryResult {
  const htmlBytes = Buffer.byteLength(body, 'utf8');
  const stripped = stripHtml(body);
  const textBytes = Buffer.byteLength(stripped, 'utf8');
  const text_html_ratio = htmlBytes > 0 ? textBytes / htmlBytes : 0;

  // Content presence is established FIRST: it is the signal that distinguishes a
  // challenge interstitial from a real page that happens to load challenge assets.
  const content_appears_rendered = detectContentPresence(body);
  const { detected: js_challenge_detected, indicators: challenge_indicators } =
    detectJsChallenge(body, content_appears_rendered);

  let status: ContentDeliveryResult['status'] = 'ok';
  if (htmlBytes === 0) {
    status = 'empty';
  } else if (js_challenge_detected) {
    status = 'js_challenge';
  } else if (text_html_ratio < 0.05 && !content_appears_rendered) {
    // Same defect class as the challenge branch above: a low text-to-HTML ratio
    // is NOT evidence that content is missing. A markup-heavy page builder can
    // emit 200KB of HTML around 4KB of real copy and still serve every word to a
    // crawler. Classifying that as "content invisible to AI crawlers" produced a
    // false prospect-facing claim. Only call it client-side rendered when the
    // content genuinely is not in the response.
    status = 'client_side_rendered';
  }

  return {
    html_bytes: htmlBytes,
    text_bytes: textBytes,
    text_html_ratio: Math.round(text_html_ratio * 1000) / 1000,
    js_challenge_detected,
    challenge_indicators,
    content_appears_rendered,
    status,
  };
}

function parseMetaContent(body: string, nameAttr: string): string | null {
  // Handles both name="x" content="y" and content="y" name="x" orderings
  const pattern = new RegExp(
    `<meta[^>]+name=["']${nameAttr}["'][^>]+content=["']([^"']+)["']` +
      `|<meta[^>]+content=["']([^"']+)["'][^>]+name=["']${nameAttr}["']`,
    'i',
  );
  const match = body.match(pattern);
  return match ? (match[1] ?? match[2] ?? null) : null;
}

function parseCanonical(body: string): string | null {
  const match = body.match(
    /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']|<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i,
  );
  return match ? (match[1] ?? match[2] ?? null) : null;
}

export function analyzeMetaTags(body: string, crawlerName: string): MetaTagsResult {
  const robotsContent = parseMetaContent(body, 'robots');
  const botSpecificContent = parseMetaContent(body, crawlerName);
  const canonical = parseCanonical(body);

  const directivesToCheck = [
    robotsContent ?? '',
    botSpecificContent ?? '',
  ]
    .join(',')
    .toLowerCase();

  // noai and noimageai are informational — they signal intent but are not
  // enforced by crawlers today. noarchive is a caching directive, not a block.
  const AI_BLOCKING_DIRECTIVES = ['noai', 'noimageai', 'noarchive'];
  const ai_blocking_directives = AI_BLOCKING_DIRECTIVES.filter((d) =>
    directivesToCheck.includes(d),
  );

  const isHardBlocked =
    directivesToCheck.includes('noindex') ||
    directivesToCheck.includes('none') ||
    directivesToCheck.includes('nofollow');

  let status: MetaTagsResult['status'] = 'ok';
  if (!robotsContent && !botSpecificContent) {
    status = 'missing';
  } else if (isHardBlocked || directivesToCheck.includes('noai')) {
    // noai is treated as a blocking directive for AEO purposes
    status = 'blocked_via_meta';
  }

  return {
    robots_directive: robotsContent,
    ai_blocking_directives,
    canonical,
    status,
  };
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

export function analyzeCloaking(
  botBody: string,
  browserBody: string,
): CloakingResult {
  if (!botBody || !browserBody) {
    return { divergence_pct: 0, status: 'not_tested' };
  }

  const botText = stripHtml(botBody).slice(0, 2000);
  const browserText = stripHtml(browserBody).slice(0, 2000);

  const botWords = tokenize(botText);
  const browserWords = tokenize(browserText);

  if (botWords.length === 0 && browserWords.length === 0) {
    return { divergence_pct: 0, status: 'not_tested' };
  }

  const botSet = new Set(botWords);
  const browserSet = new Set(browserWords);

  // Dice coefficient: 2 * |intersection| / (|A| + |B|)
  // Using unique word sets to reduce noise from repeated boilerplate
  let shared = 0;
  for (const word of botSet) {
    if (browserSet.has(word)) shared++;
  }

  const overlap = (2 * shared) / (botSet.size + browserSet.size);
  const divergence_pct = Math.round((1 - overlap) * 100) / 100;

  return {
    divergence_pct,
    status: divergence_pct > 0.3 ? 'potential_cloaking' : 'ok',
  };
}

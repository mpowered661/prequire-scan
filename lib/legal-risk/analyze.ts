import {
  attr,
  findAll,
  normalizedText,
  parseHtml,
  walkElements,
  type ElementNode,
} from '@/lib/extraction-resilience/dom';
import { FIXES, type FixId } from './fix-library';
import type { LegalRiskEvidence, LegalRiskPlatform, LegalRiskResult, LegalRiskSignal, LegalRiskStatus } from './types';
import { canonicalUrl, classifyFormEmbed, isPlaceholderHref } from './urls';

// Bump when a pattern, status rule, or disclaimer sentence changes.
export const LEGAL_RISK_VERSION = '2026-12.2';

export const PRE_CONSENT_BLOCKING_LIMIT =
  'Whether scripts are blocked before consent requires a rendered-browser check; static HTML cannot confirm pre-consent blocking.';

export const LEGAL_RISK_DISCLAIMER =
  'Technical and policy signals from static HTML only. This is not legal advice and not a compliance score or a determination that any law applies or was broken. A listed item is evidence of markup or wording in the fetched page. ' +
  PRE_CONSENT_BLOCKING_LIMIT;

const SUPERLATIVE_PHRASES =
  '#1, number one, best in the world, world\'s best, best in the industry (also nation, country, market, business, state, or city), guaranteed, risk-free, 100% guaranteed, unbeatable, certified, proven, compliant (including ADA-compliant and WCAG compliant), 100% compliant, fully compliant, meets WCAG, maintains compliance';

const SNIPPET_MAX = 160;
const EVIDENCE_MAX = 8;

type PolicyKind = 'privacy' | 'terms' | 'cookie' | 'refund';

const POLICY_KINDS: PolicyKind[] = ['privacy', 'terms', 'cookie', 'refund'];

const POLICY_LABEL: Record<PolicyKind, string> = {
  privacy: 'Privacy policy',
  terms: 'Terms',
  cookie: 'Cookie policy',
  refund: 'Refund policy',
};

export interface LegalRiskAnalyzeOptions {
  /** Submitted page, or the page a crawled section was wrapped with. */
  pageUrl?: string;
  /** Same-site policy URLs that returned HTTP 4xx or 5xx. */
  deadPolicyUrls?: string[];
}

interface Ctx {
  parents: Map<ElementNode, ElementNode>;
  pageUrl?: string;
  dead: Set<string>;
  hasTrackers: boolean;
  hasLeadForm: boolean;
  hasSms: boolean;
  hasShop: boolean;
  hasPhoneForm: boolean;
}

function clip(value: string): string {
  const t = value.replace(/\s+/g, ' ').trim();
  if (t.length <= SNIPPET_MAX) return t;
  return t.slice(0, SNIPPET_MAX - 1).trimEnd() + '…';
}

function evidence(signal: string, snippet: string, source: string | null, page?: string): LegalRiskEvidence {
  const item: LegalRiskEvidence = { signal, snippet: clip(snippet), source: source ? clip(source) : null };
  if (page) item.page_url = page;
  return item;
}

function parentMap(root: ElementNode): Map<ElementNode, ElementNode> {
  const map = new Map<ElementNode, ElementNode>();
  const walk = (node: ElementNode) => {
    for (const child of node.children) {
      if (child.type !== 'element') continue;
      map.set(child, node);
      walk(child);
    }
  };
  walk(root);
  return map;
}

function pageFor(ctx: Ctx, el: ElementNode): string | undefined {
  let current: ElementNode | undefined = el;
  while (current) {
    const marked = attr(current, 'data-legal-page');
    if (marked) return marked;
    current = ctx.parents.get(current);
  }
  return ctx.pageUrl;
}

function insideFormOrEmbed(ctx: Ctx, el: ElementNode): boolean {
  let current: ElementNode | undefined = el;
  while (current) {
    if (current.tag === 'form' || attr(current, 'data-legal-embed')) return true;
    current = ctx.parents.get(current);
  }
  return false;
}

function embedLabel(ctx: Ctx, el: ElementNode): string {
  let current: ElementNode | undefined = el;
  while (current) {
    const label = attr(current, 'data-legal-embed');
    if (label) return label;
    current = ctx.parents.get(current);
  }
  return 'Form';
}

function hrefTokens(href: string): { path: string[]; hash: string[] } {
  const trimmed = href.trim();
  if (!trimmed || /^(javascript|mailto|tel|data):/i.test(trimmed)) return { path: [], hash: [] };
  try {
    const url = new URL(trimmed, 'https://policy-check.invalid');
    const split = (value: string) => decodeURIComponent(value).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    return { path: split(url.pathname), hash: split(url.hash.replace(/^#/, '')) };
  } catch {
    return { path: [], hash: [] };
  }
}

function pathTokens(href: string): string[] {
  return hrefTokens(href).path;
}

function hrefHasPolicy(kind: PolicyKind, tokens: string[]): boolean {
  if (tokens.length === 0) return false;
  const set = new Set(tokens);
  const last = tokens[tokens.length - 1];
  if (kind === 'privacy') {
    return set.has('privacypolicy') || last === 'privacy' || (set.has('privacy') && set.has('policy'));
  }
  if (kind === 'terms') {
    if (set.has('tos') || last === 'terms' || last === 'tos') return true;
    return set.has('terms') && (set.has('policy') || set.has('service') || set.has('services') || set.has('use') || set.has('conditions') || set.has('condition'));
  }
  if (kind === 'cookie') {
    if (set.has('cookiepolicy') || set.has('cookiespolicy')) return true;
    if ((set.has('cookie') || set.has('cookies')) && set.has('policy')) return true;
    const blocked = ['settings', 'setting', 'consent', 'banner', 'preferences', 'preference'].some((t) => set.has(t));
    if (blocked || (!set.has('cookie') && !set.has('cookies'))) return false;
    const context = new Set(['cookie', 'cookies', 'policy', 'page', 'pages', 'legal', 'policies', 'info']);
    return tokens.every((t) => context.has(t));
  }
  if (set.has('refund') || set.has('refunds') || set.has('refundpolicy')) return true;
  if ((set.has('return') || set.has('returns')) && set.has('policy')) return true;
  const lastIsReturn = last === 'refund' || last === 'refunds' || last === 'return' || last === 'returns';
  if (!lastIsReturn) return false;
  if (tokens.length === 1) return true;
  return tokens.some((t) => ['legal', 'policies', 'policy', 'shop', 'store', 'pages', 'page', 'info', 'support', 'help'].includes(t));
}

function hashMatches(kind: PolicyKind, hash: string[]): boolean {
  if (hash.length === 0) return false;
  const set = new Set(hash);
  if (kind === 'cookie') return set.has('cookie') || set.has('cookies') || set.has('cookiepolicy');
  if (kind === 'refund') return set.has('refund') || set.has('refunds') || set.has('returns');
  return false;
}

function textHasPolicy(kind: PolicyKind, raw: string): boolean {
  const t = raw.replace(/\s+/g, ' ').trim().toLowerCase();
  // Link text only. A long headline that mentions a policy is not itself a policy link.
  if (!t || t.length > 80 || t.split(' ').length > 8) return false;
  if (kind === 'privacy') {
    if (/\bprivacy choices\b/.test(t) && !/\bpolicy\b/.test(t)) return false;
    return /\bprivacy policy\b/.test(t)
      || /^(?:privacy|privacy notice|data privacy)\.?$/.test(t)
      || (/\bprivacy\b/.test(t) && /\bpolicy\b/.test(t));
  }
  if (kind === 'terms') {
    return /\bterms of (?:service|use)\b/.test(t)
      || /\bterms\s+(?:and|&)\s+conditions\b/.test(t)
      || /^(?:terms|tos)\.?$/.test(t);
  }
  if (kind === 'cookie') {
    return /\bcookies?\s+policy\b/.test(t)
      || /\bcookie notice\b/.test(t)
      || /^(?:cookies?|cookie notice|cookie policy)\.?$/.test(t);
  }
  return /^(?:refunds?|refund policy|returns?|return policy|returns policy)\.?$/.test(t);
}

function anchorMatchesPolicy(kind: PolicyKind, href: string, text: string): boolean {
  const tokens = hrefTokens(href);
  return hrefHasPolicy(kind, tokens.path) || hashMatches(kind, tokens.hash) || textHasPolicy(kind, text);
}

function anchorLooksLikePolicy(href: string, text: string): boolean {
  return POLICY_KINDS.some((kind) => anchorMatchesPolicy(kind, href, text));
}

function isDeadPolicyHref(ctx: Ctx, anchor: ElementNode, href: string): boolean {
  if (ctx.dead.size === 0) return false;
  const base = pageFor(ctx, anchor) ?? ctx.pageUrl;
  if (!base) return false;
  try {
    return ctx.dead.has(canonicalUrl(new URL(href, base).href));
  } catch {
    return false;
  }
}

function policyLinks(root: ElementNode, ctx: Ctx): LegalRiskSignal {
  const found = new Map<PolicyKind, LegalRiskEvidence>();
  const problems: LegalRiskEvidence[] = [];
  const seenProblem = new Set<string>();

  for (const anchor of findAll(root, 'a')) {
    const href = attr(anchor, 'href') ?? '';
    const text = normalizedText(anchor) || href;
    if (!anchorLooksLikePolicy(href, text)) continue;
    const placeholder = isPlaceholderHref(href);
    const dead = !placeholder && isDeadPolicyHref(ctx, anchor, href);
    if (placeholder || dead) {
      // A placeholder inside a form is reported on the form signal, which can name the form.
      if (!insideFormOrEmbed(ctx, anchor)) {
        const key = `${dead ? 'broken' : 'placeholder'}|${href}|${text}`;
        if (!seenProblem.has(key)) {
          seenProblem.add(key);
          problems.push(evidence(
            dead ? 'policy:broken' : 'policy:placeholder',
            text || 'Legal link',
            href || null,
            pageFor(ctx, anchor),
          ));
        }
      }
      continue;
    }
    for (const kind of POLICY_KINDS) {
      if (found.has(kind) || !anchorMatchesPolicy(kind, href, text)) continue;
      found.set(kind, evidence(`policy:${kind}`, text || POLICY_LABEL[kind], href || null, pageFor(ctx, anchor)));
    }
  }

  const present = POLICY_KINDS.filter((kind) => found.has(kind));
  const issues: string[] = [];
  const notes: string[] = [];
  if (problems.length) issues.push('Placeholder or broken legal link found.');
  if (!found.has('privacy')) issues.push('Not found: privacy policy.');
  if (!found.has('terms')) {
    if (ctx.hasLeadForm || ctx.hasSms) issues.push('Not found: terms. A lead form or SMS consent was found, so a terms link is often expected.');
    else notes.push('Not found: terms. No lead form or SMS consent was found, so this is not marked for review.');
  }
  if (!found.has('cookie')) {
    if (ctx.hasTrackers) issues.push('Not found: cookie policy. A tracker or chat widget was found, so a cookie link is often expected.');
    else notes.push('Not found: cookie policy. No tracker was found, so this is not marked for review.');
  }
  if (!found.has('refund')) {
    if (ctx.hasShop) issues.push('Not found: refund policy. A cart or checkout was found, so a refund link is often expected.');
    else notes.push('Not found: refund policy. Informational only: no cart or checkout was detected.');
  }

  const status: LegalRiskStatus = issues.length === 0 ? 'pass' : 'warn';
  const parts: string[] = [];
  if (present.length === 0) parts.push('No privacy policy link was found in the fetched HTML.');
  else parts.push(`${present.map((kind) => POLICY_LABEL[kind]).join(', ')} link found.`);
  if (present.length === 4 && issues.length === 0) parts.push('All four policy links were found.');
  parts.push(...issues.filter((issue) => present.length > 0 || issue !== 'Not found: privacy policy.'));
  parts.push(...notes);

  return {
    id: 'policy_links',
    label: 'Policy links',
    status,
    detail: parts.join(' '),
    evidence: [...problems, ...found.values()].slice(0, EVIDENCE_MAX),
  };
}

/** Same-site policy URLs worth a HEAD check. Placeholder hosts are excluded. */
export function policyHrefsFromHtml(html: string, pageUrl: string): string[] {
  let origin: string;
  try {
    origin = new URL(pageUrl).origin;
  } catch {
    return [];
  }
  const root = parseHtml(html);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const anchor of findAll(root, 'a')) {
    const href = attr(anchor, 'href') ?? '';
    const text = normalizedText(anchor);
    if (!anchorLooksLikePolicy(href, text) || isPlaceholderHref(href)) continue;
    try {
      const abs = new URL(href, pageUrl);
      if (abs.origin !== origin) continue;
      const key = canonicalUrl(abs.href);
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(abs.href);
    } catch {
      /* skip an unparseable href */
    }
  }
  return out;
}

interface ScriptChunk {
  hay: string;
  source: string | null;
  el: ElementNode;
  tag: string;
}

function rawText(node: ElementNode): string {
  let out = '';
  for (const child of node.children) {
    if (child.type === 'text') out += child.text;
    else out += ` ${rawText(child)} `;
  }
  return out;
}

function scriptChunks(root: ElementNode): ScriptChunk[] {
  const chunks: ScriptChunk[] = [];
  for (const el of walkElements(root)) {
    if (el.tag !== 'script' && el.tag !== 'iframe' && el.tag !== 'img' && el.tag !== 'noscript') continue;
    const source = attr(el, 'src');
    const attrs = Object.entries(el.attrs).map(([key, value]) => `${key}=${value}`).join('\n');
    const hay = `${attrs}\n${rawText(el)}`;
    if (!hay.trim()) continue;
    chunks.push({ hay, source, el, tag: el.tag });
  }
  return chunks;
}

function classIdBlob(root: ElementNode): string {
  return walkElements(root)
    .map((el) => `${attr(el, 'class') ?? ''} ${attr(el, 'id') ?? ''}`)
    .join('\n');
}

const CHAT_WIDGETS: { id: string; label: string; re: RegExp }[] = [
  { id: 'intercom', label: 'Intercom', re: /widget\.intercom\.io|intercomSettings|intercomcdn\.com/i },
  { id: 'drift', label: 'Drift', re: /js\.driftt\.com|js\.drift\.com/i },
  { id: 'hubspot', label: 'HubSpot chat', re: /js\.usemessages\.com|js\.hs-scripts\.com/i },
  { id: 'zendesk', label: 'Zendesk', re: /static\.zdassets\.com|zopim\.com/i },
  { id: 'tidio', label: 'Tidio', re: /code\.tidio\.co/i },
  { id: 'crisp', label: 'Crisp', re: /client\.crisp\.chat/i },
  { id: 'livechat', label: 'LiveChat', re: /cdn\.livechatinc\.com/i },
  { id: 'tawk', label: 'Tawk.to', re: /embed\.tawk\.to/i },
  { id: 'olark', label: 'Olark', re: /static\.olark\.com/i },
  { id: 'freshchat', label: 'Freshchat', re: /wchat\.freshchat\.com|freshchat\.com/i },
  { id: 'gorgias', label: 'Gorgias', re: /gorgias-chat|static\.gorgias\.chat/i },
  { id: 'facebook_chat', label: 'Facebook customer chat', re: /fb-customerchat/i },
  { id: 'jivo', label: 'JivoChat', re: /code\.jivosite\.com/i },
  { id: 'smartsupp', label: 'Smartsupp', re: /smartsuppchat\.com/i },
  { id: 'leadconnector', label: 'LeadConnector chat', re: /widgets\.leadconnectorhq\.com\/(?:chat-widget|loader\.js)/i },
  { id: 'max', label: 'Max chat', re: /(?:^|[/"'\s])max\.[a-z0-9.-]+\/widget\.js/i },
];

const CMPS: { id: string; label: string; re: RegExp }[] = [
  { id: 'onetrust', label: 'OneTrust', re: /cookielaw\.org|onetrust|optanon/i },
  { id: 'cookiebot', label: 'Cookiebot', re: /cookiebot/i },
  { id: 'osano', label: 'Osano', re: /osano\.com/i },
  { id: 'cookieconsent', label: 'cookieconsent', re: /cookieconsent/i },
  { id: 'trustarc', label: 'TrustArc', re: /trustarc\.com|truste\.com/i },
  { id: 'quantcast', label: 'Quantcast Choice', re: /quantcast\.mgr\.consensu\.org/i },
  { id: 'cookieyes', label: 'CookieYes', re: /cookieyes\.com|cdn-cookieyes/i },
  { id: 'termly', label: 'Termly', re: /termly\.io/i },
  { id: 'iubenda', label: 'iubenda', re: /iubenda\.com/i },
  { id: 'complianz', label: 'Complianz', re: /complianz/i },
  { id: 'didomi', label: 'Didomi', re: /didomi\.io|sdk\.privacy-center\.org/i },
  { id: 'usercentrics', label: 'Usercentrics', re: /usercentrics\.eu/i },
  { id: 'klaro', label: 'Klaro', re: /klaro\.js|kiprotect\.com\/klaro/i },
  { id: 'axeptio', label: 'Axeptio', re: /axeptio/i },
  { id: 'cookiescript', label: 'CookieScript', re: /cookie-script\.com/i },
  { id: 'funding_choices', label: 'Google Funding Choices', re: /fundingchoicesmessages\.google\.com/i },
];

function chunkHas(chunks: ScriptChunk[], re: RegExp): ScriptChunk | undefined {
  return chunks.find((c) => re.test(c.hay));
}

function hasGoogleAnalytics(chunks: ScriptChunk[]): ScriptChunk | undefined {
  return chunks.find((c) => {
    const h = c.hay;
    if (/google-analytics\.com/i.test(h)) return true;
    if (/\bUA-\d{4,}-\d+\b/.test(h)) return true;
    if (/[?&]id=(?:G|GT)-[A-Z0-9]{4,}\b/.test(h)) return true;
    if (/googletagmanager\.com\/gtag\/js/i.test(h) && !/[?&]id=AW-/.test(h)) return true;
    return /gtag\s*\(/.test(h) && /\b(?:G|GT)-[A-Z0-9]{4,}\b/.test(h);
  });
}

function hasGoogleTagManager(chunks: ScriptChunk[]): ScriptChunk | undefined {
  return chunks.find((c) =>
    /googletagmanager\.com\/gtm\.js/i.test(c.hay)
    || /googletagmanager\.com\/ns\.html/i.test(c.hay)
    || /\bGTM-[A-Z0-9]+\b/.test(c.hay),
  );
}

function hasGoogleAds(chunks: ScriptChunk[]): ScriptChunk | undefined {
  return chunks.find((c) =>
    /googleadservices\.com/i.test(c.hay)
    || /doubleclick\.net/i.test(c.hay)
    || /[?&]id=AW-[A-Z0-9]+\b/.test(c.hay)
    || (/gtag\s*\(/.test(c.hay) && /\bAW-[A-Z0-9]+\b/.test(c.hay)),
  );
}

function hasMetaPixel(chunks: ScriptChunk[]): ScriptChunk | undefined {
  return chunks.find((c) =>
    /connect\.facebook\.net/i.test(c.hay)
    || /fbevents\.js/i.test(c.hay)
    || /fbq\s*\(/.test(c.hay)
    || /facebook\.com\/tr/i.test(c.hay),
  );
}

function trackersPresent(chunks: ScriptChunk[]): boolean {
  if (hasGoogleAnalytics(chunks) || hasGoogleTagManager(chunks) || hasGoogleAds(chunks) || hasMetaPixel(chunks)) return true;
  return CHAT_WIDGETS.some((widget) => chunkHas(chunks, widget.re));
}

function isOptOut(text: string, href: string): boolean {
  const t = text.replace(/\s+/g, ' ').trim().toLowerCase();
  if (t.length > 0 && t.length <= 120 && /your privacy choices|do not sell|do not share|privacy choices|\bopt[- ]out\b|\bccpa\b/.test(t)) {
    return true;
  }
  const tokens = pathTokens(href);
  if (tokens.length === 0) return false;
  const blob = tokens.join('-');
  return /do-not-sell|donotsell|privacy-choices|opt-out|optout|your-privacy-choices|\bccpa\b/.test(blob);
}

function isDeadOptOutHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed || trimmed === '#') return true;
  return /^javascript:\s*(?:void\s*\(\s*0\s*\)\s*;?|;)?\s*$/i.test(trimmed);
}

function opensConsentByScript(anchor: ElementNode): boolean {
  return /\b(?:cky-banner-element|optanon-show-settings|ot-sdk-show-settings|osano-cm-dialog)\b/i.test(attr(anchor, 'class') ?? '');
}

function trackersAndConsent(root: ElementNode, ctx: Ctx): LegalRiskSignal {
  const chunks = scriptChunks(root);
  const markup = `${chunks.map((c) => c.hay).join('\n')}\n${classIdBlob(root)}`;
  const items: LegalRiskEvidence[] = [];

  const ga = hasGoogleAnalytics(chunks);
  if (ga) items.push(evidence('tracker:google_analytics', 'Google Analytics', ga.source, pageFor(ctx, ga.el)));
  const gtm = hasGoogleTagManager(chunks);
  if (gtm) items.push(evidence('tracker:google_tag_manager', 'Google Tag Manager', gtm.source, pageFor(ctx, gtm.el)));
  const ads = hasGoogleAds(chunks);
  if (ads) items.push(evidence('tracker:google_ads', 'Google Ads / DoubleClick', ads.source, pageFor(ctx, ads.el)));
  const meta = hasMetaPixel(chunks);
  if (meta) items.push(evidence('tracker:meta_pixel', 'Meta Pixel', meta.source, pageFor(ctx, meta.el)));

  for (const widget of CHAT_WIDGETS) {
    const hit = chunkHas(chunks, widget.re);
    if (hit) items.push(evidence(`chat:${widget.id}`, widget.label, hit.source, pageFor(ctx, hit.el)));
  }

  const cmps: string[] = [];
  for (const cmp of CMPS) {
    if (!cmp.re.test(markup)) continue;
    cmps.push(cmp.label);
    items.push(evidence(`cmp:${cmp.id}`, cmp.label, null));
  }

  let optOut: LegalRiskEvidence | null = null;
  let deadOptOut = false;
  let scriptOptOut = false;
  for (const anchor of findAll(root, 'a')) {
    const href = attr(anchor, 'href') ?? '';
    const text = normalizedText(anchor);
    if (!isOptOut(text, href)) continue;
    const page = pageFor(ctx, anchor);
    if (isDeadOptOutHref(href) && !opensConsentByScript(anchor)) {
      deadOptOut = true;
      optOut = evidence('opt_out_no_destination', text || 'Opt-out link', href || null, page);
    } else {
      scriptOptOut = opensConsentByScript(anchor) && isDeadOptOutHref(href);
      optOut = evidence('opt_out', text || 'Opt-out link', href || null, page);
    }
    items.push(optOut);
    break;
  }

  const trackerNames = items
    .filter((item) => item.signal.startsWith('tracker:') || item.signal.startsWith('chat:'))
    .map((item) => item.snippet);
  const foundTrackers = trackerNames.length > 0;
  const cmpText = cmps.length > 0 ? cmps.join(', ') : 'not found';
  const optText = !optOut
    ? 'not found'
    : deadOptOut
      ? `has no destination (“${optOut.snippet}”)`
      : scriptOptOut
        ? `found (“${optOut.snippet}”); opens consent settings by script`
        : `found (“${optOut.snippet}”)`;
  const lead = foundTrackers
    ? `Found third-party script signal: ${trackerNames.join(', ')}.`
    : 'No Google Analytics, Google Tag Manager, Google Ads, Meta Pixel, or listed chat-widget script was found in the fetched HTML.';
  const optSentence = deadOptOut
    ? 'Opt-out link has no destination; confirm it opens the consent choices.'
    : scriptOptOut
      ? 'Opt-out link opens consent settings by script.'
      : '';

  const optItems = items.filter((item) => item.signal.startsWith('opt_out'));
  const rest = items.filter((item) => !item.signal.startsWith('opt_out'));
  const evidenceItems = [...rest.slice(0, EVIDENCE_MAX - optItems.length), ...optItems].slice(0, EVIDENCE_MAX);

  return {
    id: 'trackers_and_consent',
    label: 'Third-party trackers and consent signals',
    // A tracker in the HTML is a review signal even when a CMP and an opt-out
    // link are also present: static HTML cannot show that the script waits
    // for consent. A dead opt-out link is a review signal on its own.
    // Absence of those scripts, with no dead opt-out link, is the only clear result.
    status: foundTrackers || deadOptOut ? 'warn' : 'pass',
    detail: `${lead} Cookie consent manager: ${cmpText}. California “Your Privacy Choices” or opt-out link: ${optText}. ${optSentence ? `${optSentence} ` : ''}${PRE_CONSENT_BLOCKING_LIMIT}`,
    evidence: evidenceItems,
  };
}

function formBlob(form: ElementNode): string {
  const bits = [attr(form, 'id'), attr(form, 'class'), attr(form, 'action'), attr(form, 'name'), attr(form, 'aria-label')];
  for (const el of walkElements(form)) {
    if (el.tag !== 'input' && el.tag !== 'textarea' && el.tag !== 'button') continue;
    bits.push(attr(el, 'name'), attr(el, 'id'), attr(el, 'placeholder'), attr(el, 'aria-label'), attr(el, 'type'));
  }
  return bits.filter((b): b is string => !!b).join(' ').toLowerCase();
}

function hasEmailField(form: ElementNode): boolean {
  return walkElements(form).some((el) => {
    if (el.tag !== 'input' && el.tag !== 'textarea') return false;
    if ((attr(el, 'type') ?? '').toLowerCase() === 'email') return true;
    const blob = `${attr(el, 'name') ?? ''} ${attr(el, 'id') ?? ''} ${attr(el, 'placeholder') ?? ''}`.toLowerCase();
    return /\be-?mail\b/.test(blob);
  });
}

function hasPassword(form: ElementNode): boolean {
  return walkElements(form).some((el) => el.tag === 'input' && (attr(el, 'type') ?? '').toLowerCase() === 'password');
}

function hasMessageField(form: ElementNode): boolean {
  return walkElements(form).some((el) => {
    if (el.tag === 'textarea') return true;
    const blob = `${attr(el, 'name') ?? ''} ${attr(el, 'id') ?? ''} ${attr(el, 'placeholder') ?? ''}`.toLowerCase();
    return /\b(message|comment|inquiry|enquiry|question)\b/.test(blob);
  });
}

function isSearchForm(form: ElementNode): boolean {
  if ((attr(form, 'role') ?? '').toLowerCase() === 'search') return true;
  return /\bsearch\b/.test(formBlob(form)) && !hasEmailField(form);
}

function isLoginForm(form: ElementNode): boolean {
  if (!hasPassword(form)) return false;
  const blob = formBlob(form);
  if (/\b(contact|newsletter|subscribe|quote|demo|lead)\b/.test(blob)) return false;
  if (/\b(login|log-in|signin|sign-in)\b/.test(blob)) return true;
  if (/\b(register|signup|sign-up|create-account|join)\b/.test(blob)) return false;
  return !hasMessageField(form);
}

function isLeadForm(form: ElementNode): boolean {
  if (isSearchForm(form) || isLoginForm(form)) return false;
  if (hasEmailField(form)) return true;
  const blob = formBlob(form);
  if (!/\b(contact|lead|quote|demo|newsletter|subscribe|enquiry|inquiry)\b/.test(blob)) return false;
  if (hasMessageField(form)) return true;
  return walkElements(form).some((el) => {
    if (el.tag === 'textarea') return true;
    if (el.tag !== 'input') return false;
    const type = (attr(el, 'type') ?? 'text').toLowerCase();
    return !['hidden', 'submit', 'button', 'reset', 'image', 'file', 'checkbox', 'radio', 'password'].includes(type);
  });
}

function formHasPhone(form: ElementNode): boolean {
  return walkElements(form).some((el) => {
    if (el.tag !== 'input' && el.tag !== 'textarea') return false;
    if ((attr(el, 'type') ?? '').toLowerCase() === 'tel') return true;
    const blob = `${attr(el, 'name') ?? ''} ${attr(el, 'id') ?? ''} ${attr(el, 'placeholder') ?? ''}`;
    return /\b(phone|mobile|tel)\b/i.test(blob);
  });
}

function isHiddenControl(el: ElementNode): boolean {
  if ('hidden' in el.attrs) return true;
  if ((attr(el, 'type') ?? '').toLowerCase() === 'hidden') return true;
  if ((attr(el, 'aria-hidden') ?? '').toLowerCase() === 'true') return true;
  const style = (attr(el, 'style') ?? '').toLowerCase().replace(/\s/g, '');
  if (/display:none|visibility:hidden/.test(style)) return true;
  return /(?:^|\s)hidden(?:\s|$)/.test(attr(el, 'class') ?? '');
}

const CONSENT_RE = /\b(?:consent|i agree|i accept|agree to|i have read|privacy policy|terms of (?:service|use)|terms and conditions|opt[-\s]?in|permission to|gdpr|you may (?:contact|email)|marketing (?:emails?|communications?)|(?:contact|email) me)\b/i;

function elementById(root: ElementNode, id: string): ElementNode | null {
  for (const el of walkElements(root)) {
    if (attr(el, 'id') === id) return el;
  }
  return null;
}

function contains(node: ElementNode, target: ElementNode): boolean {
  for (const child of node.children) {
    if (child.type !== 'element') continue;
    if (child === target || contains(child, target)) return true;
  }
  return false;
}

function parentOf(root: ElementNode, target: ElementNode): ElementNode | null {
  for (const child of root.children) {
    if (child.type !== 'element') continue;
    if (child === target) return root;
    const found = parentOf(child, target);
    if (found) return found;
  }
  return null;
}

/** Text that follows a checkbox in its parent, stopping at the next control. */
function textAfterControl(input: ElementNode, form: ElementNode): string {
  const parent = parentOf(form, input);
  if (!parent) return '';
  const index = parent.children.indexOf(input);
  const bits: string[] = [];
  for (const child of parent.children.slice(index + 1)) {
    if (child.type === 'text') {
      bits.push(child.text);
      continue;
    }
    if (child.tag === 'input' || child.tag === 'button' || child.tag === 'textarea' || child.tag === 'select') break;
    const text = normalizedText(child);
    if (text) bits.push(text);
  }
  return bits.join(' ').replace(/\s+/g, ' ').trim();
}

function checkboxLabel(input: ElementNode, form: ElementNode, root: ElementNode): string {
  const parts: string[] = [];
  const aria = attr(input, 'aria-label');
  if (aria) parts.push(aria);
  const labelledBy = attr(input, 'aria-labelledby');
  if (labelledBy) {
    for (const id of labelledBy.split(/\s+/)) {
      const target = elementById(root, id);
      if (target) parts.push(normalizedText(target));
    }
  }
  const inputId = attr(input, 'id');
  if (inputId) {
    for (const label of findAll(root, 'label')) {
      if (attr(label, 'for') === inputId) parts.push(normalizedText(label));
    }
  }
  for (const label of findAll(form, 'label')) {
    if (contains(label, input)) parts.push(normalizedText(label));
  }
  const after = textAfterControl(input, form);
  if (after) parts.push(after);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

interface EmbedHit {
  provider: string;
  source: string;
  el: ElementNode;
}

function findUnreadEmbeds(root: ElementNode): EmbedHit[] {
  const hits: EmbedHit[] = [];
  const seen = new Set<string>();
  for (const el of walkElements(root)) {
    if (el.tag !== 'iframe' && el.tag !== 'script') continue;
    const src = attr(el, 'src');
    if (!src) continue;
    const kind = classifyFormEmbed(src);
    if (!kind) continue;
    // Iframe documents are fetched when a fetcher is provided and then inlined.
    // A script loader has no document to read. Either one still in the tree was not read.
    if (el.tag === 'script' || kind.fetchable) {
      const key = `${kind.provider}|${src}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hits.push({ provider: kind.provider, source: src, el });
    }
  }
  return hits;
}

function findFormPlaceholders(root: ElementNode, ctx: Ctx): LegalRiskEvidence[] {
  const items: LegalRiskEvidence[] = [];
  const seen = new Set<string>();
  for (const anchor of findAll(root, 'a')) {
    if (!insideFormOrEmbed(ctx, anchor)) continue;
    const href = attr(anchor, 'href') ?? '';
    const text = normalizedText(anchor);
    if (!isPlaceholderHref(href)) continue;
    if (!anchorLooksLikePolicy(href, text) && !/\b(terms|privacy|conditions)\b/i.test(text)) continue;
    const key = `${href}|${text}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const label = embedLabel(ctx, anchor);
    items.push(evidence('form_placeholder_link', `${label}: ${text || 'legal link'}`, href || null, pageFor(ctx, anchor)));
  }
  return items;
}

function formConsent(root: ElementNode, ctx: Ctx): LegalRiskSignal {
  const forms = findAll(root, 'form').filter(isLeadForm);
  const embeds = findUnreadEmbeds(root);
  const placeholders = findFormPlaceholders(root, ctx);
  if (forms.length === 0 && embeds.length === 0 && placeholders.length === 0) {
    return {
      id: 'form_consent',
      label: 'Form consent checkboxes',
      status: 'pass',
      detail: 'No lead, contact, or email form was found in the fetched HTML. Search and login forms are not counted.',
      evidence: [],
    };
  }

  const missing: LegalRiskEvidence[] = [];
  const present: LegalRiskEvidence[] = [];
  forms.forEach((form, index) => {
    const source = attr(form, 'action') || (attr(form, 'id') ? `#${attr(form, 'id')}` : null);
    const page = pageFor(ctx, form);
    const boxes = walkElements(form).filter((el) =>
      el.tag === 'input' && (attr(el, 'type') ?? '').toLowerCase() === 'checkbox' && !isHiddenControl(el),
    );
    const explicit = boxes
      .map((box) => checkboxLabel(box, form, root))
      .find((label) => CONSENT_RE.test(label));
    if (explicit) {
      present.push(evidence('form_consent_present', explicit, source, page));
      return;
    }
    const weak = boxes.map((box) => checkboxLabel(box, form, root)).find((label) => label.length > 0);
    missing.push(evidence(
      'form_missing_consent',
      weak ? `Checkbox label is not an explicit consent statement: “${weak}”` : `Form ${index + 1} has no consent checkbox`,
      source,
      page,
    ));
  });

  const unread = embeds.map((embed) => evidence(
    'form_embedded_unchecked',
    `Embedded ${embed.provider} form found, contents not checked`,
    embed.source,
    pageFor(ctx, embed.el),
  ));

  let status: LegalRiskStatus;
  if (placeholders.length > 0 || missing.length > 0) status = 'warn';
  else if (unread.length > 0) status = 'not_assessable';
  else status = 'pass';

  const parts: string[] = [];
  if (unread.length > 0 && forms.length === 0 && placeholders.length === 0 && missing.length === 0) {
    parts.push('Embedded form found, contents not checked. The scanner did not read the form, so this is not a clear result.');
  } else {
    if (forms.length > 0) {
      parts.push(missing.length === 0
        ? `${present.length} lead, contact, or email form${present.length === 1 ? '' : 's'} include a checkbox whose label states consent, agreement, or permission.`
        : `${missing.length} of ${forms.length} lead, contact, or email form${forms.length === 1 ? '' : 's'} ha${missing.length === 1 ? 's' : 've'} no explicit consent checkbox. A checkbox counts only when its label states consent, agreement, or permission.`);
    }
    if (placeholders.length > 0) parts.push('Form terms link goes to a placeholder.');
    if (unread.length > 0) parts.push('Embedded form found, contents not checked.');
  }

  return {
    id: 'form_consent',
    label: 'Form consent checkboxes',
    status,
    detail: parts.join(' '),
    evidence: [...placeholders, ...missing, ...unread, ...present].slice(0, EVIDENCE_MAX),
  };
}

const STREET_RE = /\b\d{1,6}\s+[A-Za-z0-9.'#-]+(?:\s+[A-Za-z0-9.'#-]+){0,5}\s(?:street|st|avenue|ave|road|rd|boulevard|blvd|drive|dr|lane|ln|way|court|ct|place|pl|terrace|ter|circle|cir|highway|hwy|parkway|pkwy)\b\.?/i;
const PO_RE = /\bP\.?\s*O\.?\s*Box\s+\d+/i;
const PHONE_RE = /(?:\+?1[\s.-])?(?:\(\d{3}\)[\s.-]?|\d{3}[\s.-])\d{3}[\s.-]\d{4}\b/g;
const EMAIL_RE = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const EMAIL_DENY = /(?:^|\/)(?:no-?reply|donotreply)@|@(?:example\.(?:com|org|net)|sentry\.io|wixpress\.com|schema\.org|email\.com|domain\.com)$/i;

function bodyText(root: ElementNode): string {
  const skip = new Set(['script', 'style', 'noscript', 'template']);
  const walk = (el: ElementNode): string => {
    if (skip.has(el.tag)) return '';
    let out = '';
    for (const child of el.children) {
      if (child.type === 'text') out += child.text;
      else out += ` ${walk(child)} `;
    }
    return out;
  };
  return walk(root).replace(/\s+/g, ' ').trim();
}

function isContactLink(text: string, href: string): boolean {
  const tokens = pathTokens(href);
  if (tokens.includes('contact')) return true;
  if (tokens.includes('get') && tokens.includes('touch')) return true;
  const t = text.replace(/\s+/g, ' ').trim().toLowerCase();
  if (!t || t.length > 40) return false;
  return /^(?:contact|contact us|get in touch|reach us|contact me)\.?$/.test(t);
}

function businessContact(root: ElementNode, ctx: Ctx): LegalRiskSignal {
  const text = bodyText(root);
  const items: LegalRiskEvidence[] = [];

  const street = text.match(STREET_RE)?.[0] ?? text.match(PO_RE)?.[0];
  const addressEl = findAll(root, 'address').map((el) => normalizedText(el)).find((t) => STREET_RE.test(t) || PO_RE.test(t) || /\b\d{5}(?:-\d{4})?\b/.test(t));
  if (street || addressEl) items.push(evidence('contact:address', street || addressEl || 'Address', null, ctx.pageUrl));

  let phone: { snippet: string; source: string | null } | null = null;
  for (const anchor of findAll(root, 'a')) {
    const href = attr(anchor, 'href') ?? '';
    if (!/^tel:/i.test(href)) continue;
    phone = { snippet: normalizedText(anchor) || href, source: href };
    break;
  }
  if (!phone) {
    PHONE_RE.lastIndex = 0;
    const match = text.match(PHONE_RE)?.[0];
    if (match) phone = { snippet: match, source: null };
  }
  if (phone) items.push(evidence('contact:phone', phone.snippet, phone.source, ctx.pageUrl));

  let email: { snippet: string; source: string | null } | null = null;
  for (const anchor of findAll(root, 'a')) {
    const href = attr(anchor, 'href') ?? '';
    if (!/^mailto:/i.test(href)) continue;
    const addr = href.slice('mailto:'.length).split('?')[0].split(',')[0].trim();
    if (!addr || EMAIL_DENY.test(addr)) continue;
    email = { snippet: addr, source: href };
    break;
  }
  if (!email) {
    EMAIL_RE.lastIndex = 0;
    const matches = text.match(EMAIL_RE) ?? [];
    const addr = matches.find((m) => !EMAIL_DENY.test(m));
    if (addr) email = { snippet: addr, source: null };
  }
  if (email) items.push(evidence('contact:email', email.snippet, email.source, ctx.pageUrl));

  for (const anchor of findAll(root, 'a')) {
    const href = attr(anchor, 'href') ?? '';
    const label = normalizedText(anchor);
    if (!isContactLink(label, href)) continue;
    items.push(evidence('contact:page', label || 'Contact', href || null, pageFor(ctx, anchor)));
    break;
  }

  const channels = items.map((item) => item.signal.replace('contact:', ''));
  const names: Record<string, string> = { address: 'physical address', phone: 'phone', email: 'business email', page: 'contact-page link' };
  const found = channels.map((c) => names[c] ?? c);
  const missing = ['address', 'phone', 'email', 'page'].filter((c) => !channels.includes(c)).map((c) => names[c]);

  return {
    id: 'business_contact',
    label: 'Visible business contact details',
    status: found.length > 0 ? 'pass' : 'warn',
    detail: found.length === 0
      ? 'No physical address, phone, business email, or contact-page link was found in the HTML body. Script, style, and JSON-LD are not treated as visible contact details.'
      : `Found ${found.join(', ')}.${missing.length ? ` Not found: ${missing.join(', ')}.` : ''} Script, style, and JSON-LD are not treated as visible contact details.`,
    evidence: items,
  };
}

const SUPERLATIVES: { id: string; label: string; re: RegExp }[] = [
  { id: 'hundred_percent_guaranteed', label: '100% guaranteed', re: /\b100\s*%\s+guarantee[ds]?\b/gi },
  { id: 'risk_free', label: 'risk-free', re: /\b(?:100\s*%\s*)?risk[-\s]?free\b/gi },
  { id: 'best_in_the_world', label: 'best in the world', re: /\b(?:best\s+in\s+the\s+world|world['’]s\s+best)\b/gi },
  { id: 'best_in_class', label: 'best in the industry', re: /\bbest\s+in\s+the\s+(?:industry|nation|country|market|business|state|city)\b/gi },
  { id: 'number_one', label: '#1 or number one', re: /(?:#\s*1\b|\bno\.?\s*1\b|\bnumber[\s-]one\b|\bnumber\s+1\b)/gi },
  { id: 'unbeatable', label: 'unbeatable', re: /\bunbeatable\b/gi },
  { id: 'guaranteed', label: 'guaranteed', re: /\bguarantee[ds]?\b/gi },
];

const CLAIMS: { id: string; label: string; re: RegExp }[] = [
  { id: 'hundred_percent_compliant', label: '100% compliant', re: /\b100\s*%\s+compliant\b/gi },
  { id: 'fully_compliant', label: 'fully compliant', re: /\bfully\s+compliant\b/gi },
  { id: 'ada_compliant', label: 'ADA-compliant', re: /\bADA[-\s]?compliant\b/gi },
  { id: 'wcag_compliant', label: 'WCAG compliant', re: /\bWCAG\b(?:\s+[\d.]+)?(?:\s+[A-Z]{1,3})?\s+compliant\b/gi },
  { id: 'meets_wcag', label: 'meets WCAG', re: /\bmeets\s+WCAG\b/gi },
  { id: 'maintains_compliance', label: 'maintains compliance', re: /\bmaintains\s+compliance\b/gi },
  { id: 'certified', label: 'certified', re: /\bcertified\b/gi },
  { id: 'proven', label: 'proven', re: /\bproven\b/gi },
  { id: 'compliant', label: 'compliant', re: /\bcompliant\b/gi },
];

const NEGATION_WORD = /^(?:not|no|never|cannot|can't|cant|don't|dont|doesn't|doesnt|isn't|isnt|aren't|arent|wasn't|wasnt|weren't|werent|won't|wont|wouldn't|wouldnt|shouldn't|shouldnt)$/i;

function isNegated(prose: string, start: number, end: number): boolean {
  const window = prose.slice(Math.max(0, start - 160), start);
  const boundary = Math.max(window.lastIndexOf('.'), window.lastIndexOf('!'), window.lastIndexOf('?'), window.lastIndexOf('\n'));
  const sentence = (boundary === -1 ? window : window.slice(boundary + 1)).trim();
  const words = sentence.split(/\s+/).filter(Boolean).slice(-4);
  if (words.some((word) => NEGATION_WORD.test(word.replace(/[’']/g, "'").replace(/[^a-z']/gi, '')))) return true;
  if (/non[-–—\s]*$/i.test(window)) return true;
  const after = prose.slice(end);
  const question = after.indexOf('?');
  if (question < 0 || /[.!]/.test(after.slice(0, question))) return false;
  return /^\s*no\b/i.test(after.slice(question + 1));
}

const TESTIMONIAL_RE = /testimonial|customer[-_]?review|client[-_]?review|client[-_]?quote|review[-_]?quote|customer[-_]?quote/i;

function isTestimonialContainer(el: ElementNode): boolean {
  return TESTIMONIAL_RE.test(`${attr(el, 'class') ?? ''} ${attr(el, 'id') ?? ''}`);
}

function isFakePerson(text: string): boolean {
  const t = text.trim().toLowerCase().replace(/[.|].*$/, '').replace(/,.*$/, '').replace(/\s*[—–-]\s*.*$/, '').trim();
  return /^(?:a |our |the )?(?:satisfied |happy |valued |verified )?(?:customer|client|buyer|user|reviewer|guest|patient)s?$/.test(t);
}

function isNameLike(text: string): boolean {
  const t = text.trim();
  if (!t || isFakePerson(t) || /\banonymous\b/i.test(t)) return false;
  return /^[A-Z][a-z]+(?:\s+[A-Z]\.?)?(?:\s+[A-Z][a-z]+){1,2}(?:\s*[|—–,-]\s*.+)?$/.test(t);
}

function isAnonymousText(text: string): boolean {
  return /\banonymous\b/i.test(text) || /^anon\.?$/i.test(text.trim());
}

function byline(container: ElementNode): string | null {
  const nodes = walkElements(container).filter((el) => {
    const blob = `${attr(el, 'class') ?? ''} ${attr(el, 'id') ?? ''}`;
    if (el.tag === 'cite' || el.tag === 'figcaption') return true;
    if ((attr(el, 'itemprop') ?? '') === 'author') return true;
    return /(^|[^a-z])(author|attribution|reviewer|customer-name|client-name)([^a-z]|$)/i.test(blob);
  });
  for (let i = nodes.length - 1; i >= 0; i--) {
    const t = normalizedText(nodes[i]);
    if (t) return t;
  }
  const shorts = walkElements(container).filter((el) =>
    ['p', 'span', 'footer', 'cite', 'figcaption', 'strong'].includes(el.tag),
  );
  for (let i = shorts.length - 1; i >= 0; i--) {
    const t = normalizedText(shorts[i]);
    if (!t || t.length > 60) continue;
    if (isNameLike(t) || isAnonymousText(t) || isFakePerson(t)) return t;
  }
  return null;
}

function snippetAround(text: string, index: number, length: number): string {
  const start = Math.max(0, index - 50);
  const end = Math.min(text.length, index + length + 50);
  let s = text.slice(start, end).replace(/\s+/g, ' ').trim();
  if (start > 0) s = `…${s}`;
  if (end < text.length) s = `${s}…`;
  return clip(s);
}

function claimText(root: ElementNode): string {
  const skip = new Set(['script', 'style', 'noscript', 'template', 'pre', 'code', 'kbd', 'samp']);
  const walk = (el: ElementNode): string => {
    if (skip.has(el.tag)) return '';
    let out = '';
    for (const child of el.children) {
      if (child.type === 'text') out += child.text;
      else out += ` ${walk(child)} `;
    }
    return out;
  };
  return walk(root).replace(/\s+/g, ' ').trim();
}

function claimPages(root: ElementNode, ctx: Ctx): { page?: string; text: string }[] {
  const sections = walkElements(root).filter((el) => attr(el, 'data-legal-page'));
  if (sections.length === 0) return [{ page: ctx.pageUrl, text: claimText(root) }];
  return sections.map((section) => ({
    page: attr(section, 'data-legal-page') ?? ctx.pageUrl,
    text: claimText(section),
  }));
}

function testimonialsAndSuperlatives(root: ElementNode, ctx: Ctx): LegalRiskSignal {
  const items: LegalRiskEvidence[] = [];
  const candidates = walkElements(root).filter((el) =>
    isTestimonialContainer(el) || (el.tag === 'blockquote' && isAnonymousText(normalizedText(el))),
  );
  const outermost = candidates.filter((el) => !candidates.some((other) => other !== el && contains(other, el)));

  let anonymous = 0;
  let unattributed = 0;
  for (const el of outermost) {
    const quote = normalizedText(el);
    if (quote.length < 2) continue;
    const line = byline(el) ?? '';
    if (isAnonymousText(quote) || isAnonymousText(line)) {
      anonymous += 1;
      items.push(evidence('testimonial:anonymous', quote, null, pageFor(ctx, el)));
      continue;
    }
    if (!isTestimonialContainer(el)) continue;
    if (isNameLike(line)) continue;
    unattributed += 1;
    items.push(evidence('testimonial:unattributed', quote, null, pageFor(ctx, el)));
  }

  let superlatives = 0;
  let claims = 0;
  const patterns = [
    ...SUPERLATIVES.map((pattern) => ({ ...pattern, kind: 'superlative' as const })),
    ...CLAIMS.map((pattern) => ({ ...pattern, kind: 'claim' as const })),
  ];
  for (const page of claimPages(root, ctx)) {
    const spans: { start: number; end: number }[] = [];
    for (const pattern of patterns) {
      pattern.re.lastIndex = 0;
      for (const match of page.text.matchAll(pattern.re)) {
        const start = match.index ?? 0;
        const end = start + match[0].length;
        if (spans.some((span) => start < span.end && end > span.start)) continue;
        if (isNegated(page.text, start, end)) continue;
        spans.push({ start, end });
        if (pattern.kind === 'claim') claims += 1;
        else superlatives += 1;
        items.push(evidence(`${pattern.kind}:${pattern.id}`, snippetAround(page.text, start, match[0].length), null, page.page));
      }
    }
  }

  const notes: string[] = [];
  if (anonymous) notes.push(`${anonymous} testimonial${anonymous === 1 ? '' : 's'} attributed to Anonymous`);
  if (unattributed) notes.push(`${unattributed} testimonial container${unattributed === 1 ? '' : 's'} without a personal name`);
  if (superlatives) notes.push(`${superlatives} superlative phrase${superlatives === 1 ? '' : 's'}`);
  if (claims) notes.push(`${claims} claim phrase${claims === 1 ? '' : 's'}`);

  const rules = `Testimonial containers (and blockquotes that say Anonymous) are checked; ordinary blockquotes are not treated as testimonials. Superlative phrases: ${SUPERLATIVE_PHRASES}. Phrases negated within four words, or asked and then answered “No”, are not flagged.`;
  const status: LegalRiskStatus = notes.length === 0 ? 'pass' : 'warn';
  const detail = status === 'pass'
    ? `No anonymous attribution, no testimonial container without a personal name, and no tracked superlative or claim phrase in the HTML body. ${rules}`
    : `${notes.join('; ')}. Wording and attribution signals only — not a finding that a claim is false or that a law applies. ${rules}`;

  return {
    id: 'testimonials_and_superlatives',
    label: 'Testimonials and superlative claims',
    status,
    detail,
    evidence: items.slice(0, EVIDENCE_MAX),
  };
}

const OVERLAY_RE = /acsbapp\.com|accessibe\.com|userway\.org/i;

function overlaySignal(root: ElementNode, ctx: Ctx): LegalRiskSignal {
  const hits = scriptChunks(root).filter((chunk) =>
    (chunk.tag === 'script' || chunk.tag === 'iframe' || chunk.tag === 'noscript') && OVERLAY_RE.test(chunk.hay),
  );
  if (hits.length === 0) {
    return {
      id: 'accessibility_overlay',
      label: 'Accessibility overlay scripts',
      status: 'pass',
      detail: 'No accessibility overlay script (acsbapp.com, accessibe.com, or userway.org) was found in a script or iframe. Links to those hosts are not counted.',
      evidence: [],
    };
  }
  const evidenceItems = hits.slice(0, EVIDENCE_MAX).map((hit) => {
    const id = /userway\.org/i.test(hit.hay) ? 'userway' : /acsbapp\.com/i.test(hit.hay) ? 'acsbapp' : 'accessibe';
    const label = id === 'userway' ? 'UserWay overlay' : 'accessiBe overlay';
    return evidence(`overlay:${id}`, label, hit.source, pageFor(ctx, hit.el));
  });
  return {
    id: 'accessibility_overlay',
    label: 'Accessibility overlay scripts',
    status: 'warn',
    detail: 'Informational: an accessibility overlay script was found. Overlay scripts add a toolbar. This is not a finding that the page meets or misses any standard.',
    evidence: evidenceItems,
  };
}

function shortcodeSignal(root: ElementNode): LegalRiskSignal {
  const prose = claimText(root);
  const match = prose.match(/\[et_pb_[a-z0-9_]+/i);
  if (!match || match.index === undefined) {
    return {
      id: 'builder_shortcodes',
      label: 'Unrendered builder shortcodes',
      status: 'pass',
      detail: 'No unrendered builder shortcode (such as [et_pb_) was found in the page text.',
      evidence: [],
    };
  }
  return {
    id: 'builder_shortcodes',
    label: 'Unrendered builder shortcodes',
    status: 'warn',
    detail: 'Informational: an unrendered builder shortcode is visible in the page text. The builder did not turn it into HTML.',
    evidence: [evidence('shortcode:divi', snippetAround(prose, match.index, match[0].length), null)],
  };
}

function hasShop(root: ElementNode): boolean {
  for (const anchor of findAll(root, 'a')) {
    const href = attr(anchor, 'href') ?? '';
    if (/\/(?:cart|checkout|basket)(?:\/|$|\?|#)/i.test(href) || /[?&]add-to-cart=/i.test(href)) return true;
  }
  for (const el of walkElements(root)) {
    if (el.tag !== 'button' && el.tag !== 'input') continue;
    const blob = `${attr(el, 'class') ?? ''} ${attr(el, 'value') ?? ''} ${normalizedText(el)}`;
    if (/\b(add to cart|checkout|buy now)\b/i.test(blob)) return true;
  }
  return false;
}

function hasSmsLanguage(root: ElementNode): boolean {
  return /\b(sms|text messages|message and data rates)\b/i.test(bodyText(root));
}

function hasInlinedEmbed(root: ElementNode): boolean {
  return walkElements(root).some((el) => !!attr(el, 'data-legal-embed'));
}

function buildCtx(root: ElementNode, options?: LegalRiskAnalyzeOptions): Ctx {
  const forms = findAll(root, 'form').filter(isLeadForm);
  const unread = findUnreadEmbeds(root);
  const inlined = hasInlinedEmbed(root);
  const phoneOnForm = forms.some(formHasPhone) || walkElements(root).some((el) => !!attr(el, 'data-legal-embed') && formHasPhone(el));
  return {
    parents: parentMap(root),
    pageUrl: options?.pageUrl,
    dead: new Set((options?.deadPolicyUrls ?? []).map((url) => canonicalUrl(url))),
    hasTrackers: trackersPresent(scriptChunks(root)),
    hasLeadForm: forms.length > 0 || unread.length > 0 || inlined,
    hasSms: phoneOnForm || hasSmsLanguage(root),
    hasShop: hasShop(root),
    hasPhoneForm: phoneOnForm,
  };
}

function guessPlatform(html: string): LegalRiskPlatform {
  if (/wp-content|wp-includes/i.test(html)) return 'wordpress';
  if (/wix\.com|wixsite\.com|x-wix-/i.test(html)) return 'wix';
  if (/squarespace/i.test(html)) return 'squarespace';
  return 'html';
}

function foundPolicies(signal: LegalRiskSignal): Set<PolicyKind> {
  const found = new Set<PolicyKind>();
  for (const item of signal.evidence) {
    const kind = item.signal.replace('policy:', '');
    if (kind === 'privacy' || kind === 'terms' || kind === 'cookie' || kind === 'refund') found.add(kind);
  }
  return found;
}

function applyFixes(signal: LegalRiskSignal, ids: FixId[], pageUrl?: string): LegalRiskSignal {
  if ((signal.status !== 'warn' && signal.status !== 'not_assessable') || ids.length === 0) return signal;
  const unique = [...new Set(ids)].sort((a, b) => FIXES[a].priority - FIXES[b].priority);
  const page = signal.evidence.find((item) => item.page_url)?.page_url ?? pageUrl;
  return {
    ...signal,
    priority: FIXES[unique[0]].priority,
    why: unique.map((id) => FIXES[id].why).join(' ').slice(0, 4000),
    fixes: unique.map((id) => ({ ...FIXES[id].fix })),
    ...(page ? { page_url: page } : {}),
  };
}

function decorate(signals: LegalRiskSignal[], ctx: Ctx): LegalRiskSignal[] {
  return signals.map((signal) => {
    if (signal.id === 'policy_links') {
      const found = foundPolicies(signal);
      const ids: FixId[] = [];
      if (signal.evidence.some((item) => item.signal === 'policy:placeholder' || item.signal === 'policy:broken')) {
        ids.push('legal:placeholder_link');
      }
      if (!found.has('privacy')) ids.push('legal:missing_privacy');
      if (!found.has('terms') && (ctx.hasLeadForm || ctx.hasSms)) ids.push('legal:missing_terms');
      if (!found.has('cookie') && ctx.hasTrackers) ids.push('legal:missing_cookie');
      if (!found.has('refund') && ctx.hasShop) ids.push('legal:missing_refund');
      return applyFixes(signal, ids, ctx.pageUrl);
    }
    if (signal.id === 'trackers_and_consent') {
      const ids: FixId[] = [];
      if (signal.evidence.some((item) => item.signal === 'opt_out_no_destination')) ids.push('legal:opt_out_no_destination');
      if (signal.evidence.some((item) => item.signal.startsWith('tracker:') || item.signal.startsWith('chat:'))) {
        ids.push('legal:trackers_consent');
      }
      return applyFixes(signal, ids, ctx.pageUrl);
    }
    if (signal.id === 'form_consent') {
      const ids: FixId[] = [];
      if (signal.evidence.some((item) => item.signal === 'form_placeholder_link')) ids.push('legal:form_placeholder_link');
      if (signal.evidence.some((item) => item.signal === 'form_missing_consent')) {
        ids.push(ctx.hasPhoneForm ? 'legal:sms_form_consent' : 'legal:form_missing_consent');
      }
      if (signal.evidence.some((item) => item.signal === 'form_embedded_unchecked')) ids.push('legal:embedded_form');
      return applyFixes(signal, ids, ctx.pageUrl);
    }
    if (signal.id === 'business_contact') return applyFixes(signal, ['legal:missing_contact'], ctx.pageUrl);
    if (signal.id === 'testimonials_and_superlatives') return applyFixes(signal, ['legal:claims'], ctx.pageUrl);
    if (signal.id === 'accessibility_overlay') return applyFixes(signal, ['legal:overlay'], ctx.pageUrl);
    return applyFixes(signal, ['legal:shortcode'], ctx.pageUrl);
  });
}

/**
 * Static-HTML legal-risk signals. Deterministic: no model call and no score.
 * Every signal quotes what the HTML contained or says that it was absent.
 * Pass `pageUrl` when the HTML was wrapped with data-legal-page markers.
 */
export function analyzeLegalRisk(html: string, options?: LegalRiskAnalyzeOptions): LegalRiskResult {
  const root = parseHtml(html ?? '');
  const ctx = buildCtx(root, options);
  const signals = decorate([
    policyLinks(root, ctx),
    trackersAndConsent(root, ctx),
    formConsent(root, ctx),
    businessContact(root, ctx),
    testimonialsAndSuperlatives(root, ctx),
    overlaySignal(root, ctx),
    shortcodeSignal(root),
  ], ctx);
  return {
    disclaimer: LEGAL_RISK_DISCLAIMER,
    signals,
    meta: {
      engine_version: LEGAL_RISK_VERSION,
      method: 'static_html_pattern_match',
      platform: guessPlatform(html ?? ''),
    },
  };
}

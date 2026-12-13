import {
  attr,
  findAll,
  normalizedText,
  parseHtml,
  walkElements,
  type ElementNode,
} from '@/lib/extraction-resilience/dom';
import type { LegalRiskEvidence, LegalRiskResult, LegalRiskSignal, LegalRiskStatus } from './types';

// Bump when a pattern, status rule, or disclaimer sentence changes.
export const LEGAL_RISK_VERSION = '2026-12';

export const PRE_CONSENT_BLOCKING_LIMIT =
  'Whether scripts are blocked before consent requires a rendered-browser check; static HTML cannot confirm pre-consent blocking.';

export const LEGAL_RISK_DISCLAIMER =
  'Technical and policy signals from static HTML only. This is not legal advice and not a compliance score or a determination that any law applies or was broken. A listed item is evidence of markup or wording in the fetched page. ' +
  PRE_CONSENT_BLOCKING_LIMIT;

const SUPERLATIVE_PHRASES =
  '#1, number one, best in the world, world\'s best, best in the industry (also nation, country, market, business, state, or city), guaranteed, risk-free, 100% guaranteed, unbeatable';

const SNIPPET_MAX = 160;
const EVIDENCE_MAX = 8;

type PolicyKind = 'privacy' | 'terms' | 'cookie' | 'refund';

const POLICY_LABEL: Record<PolicyKind, string> = {
  privacy: 'Privacy policy',
  terms: 'Terms',
  cookie: 'Cookie policy',
  refund: 'Refund policy',
};

function clip(value: string): string {
  const t = value.replace(/\s+/g, ' ').trim();
  if (t.length <= SNIPPET_MAX) return t;
  return t.slice(0, SNIPPET_MAX - 1).trimEnd() + '…';
}

function evidence(signal: string, snippet: string, source: string | null): LegalRiskEvidence {
  return { signal, snippet: clip(snippet), source: source ? clip(source) : null };
}

function contains(node: ElementNode, target: ElementNode): boolean {
  for (const child of node.children) {
    if (child.type !== 'element') continue;
    if (child === target || contains(child, target)) return true;
  }
  return false;
}

function pathTokens(href: string): string[] {
  const trimmed = href.trim();
  if (!trimmed || /^(javascript|mailto|tel|data):/i.test(trimmed)) return [];
  try {
    const url = new URL(trimmed, 'https://policy-check.invalid');
    return decodeURIComponent(url.pathname).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  } catch {
    return [];
  }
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
      || /\bterms and conditions\b/.test(t)
      || /^(?:terms|tos)\.?$/.test(t);
  }
  if (kind === 'cookie') return /\bcookies?\s+policy\b/.test(t);
  return /^(?:refunds?|refund policy|returns?|return policy|returns policy)\.?$/.test(t);
}

function policyLinks(root: ElementNode): LegalRiskSignal {
  const found = new Map<PolicyKind, LegalRiskEvidence>();
  for (const anchor of findAll(root, 'a')) {
    const href = attr(anchor, 'href') ?? '';
    const text = normalizedText(anchor) || href;
    const tokens = pathTokens(href);
    for (const kind of ['privacy', 'terms', 'cookie', 'refund'] as const) {
      if (found.has(kind)) continue;
      if (!hrefHasPolicy(kind, tokens) && !textHasPolicy(kind, text)) continue;
      found.set(kind, evidence(`policy:${kind}`, text || POLICY_LABEL[kind], href || null));
    }
  }

  const missing = (['privacy', 'terms', 'cookie', 'refund'] as const).filter((k) => !found.has(k));
  const present = (['privacy', 'terms', 'cookie', 'refund'] as const).filter((k) => found.has(k));
  const status: LegalRiskStatus = missing.length === 0 ? 'pass' : 'warn';
  const detail = present.length === 0
    ? 'No privacy, terms, cookie-policy, or refund-policy link was found in the fetched HTML.'
    : `${present.map((k) => POLICY_LABEL[k]).join(', ')} link found. ${
        missing.length === 0
          ? 'All four policy links were found.'
          : `Not found: ${missing.map((k) => POLICY_LABEL[k].toLowerCase()).join(', ')}.`
      }`;

  return {
    id: 'policy_links',
    label: 'Policy links',
    status,
    detail,
    evidence: [...found.values()],
  };
}

interface ScriptChunk {
  hay: string;
  source: string | null;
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
    const text = rawText(el);
    const hay = `${source ?? ''}\n${text}`;
    if (!hay.trim()) continue;
    chunks.push({ hay, source });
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
    if (/googletagmanager\.com\/gtag\/js/i.test(h)) return true;
    if (/\bUA-\d{4,}-\d+\b/.test(h)) return true;
    if (/[?&]id=G-[A-Z0-9]{4,}\b/.test(h)) return true;
    return /gtag\s*\(/.test(h) && /\bG-[A-Z0-9]{4,}\b/.test(h);
  });
}

function hasGoogleTagManager(chunks: ScriptChunk[]): ScriptChunk | undefined {
  return chunks.find((c) =>
    /googletagmanager\.com\/gtm\.js/i.test(c.hay)
    || /googletagmanager\.com\/ns\.html/i.test(c.hay)
    || /\bGTM-[A-Z0-9]+\b/.test(c.hay),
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

function trackersAndConsent(root: ElementNode): LegalRiskSignal {
  const chunks = scriptChunks(root);
  const markup = `${chunks.map((c) => c.hay).join('\n')}\n${classIdBlob(root)}`;
  const items: LegalRiskEvidence[] = [];

  const ga = hasGoogleAnalytics(chunks);
  if (ga) items.push(evidence('tracker:google_analytics', 'Google Analytics', ga.source));
  const gtm = hasGoogleTagManager(chunks);
  if (gtm) items.push(evidence('tracker:google_tag_manager', 'Google Tag Manager', gtm.source));
  const meta = hasMetaPixel(chunks);
  if (meta) items.push(evidence('tracker:meta_pixel', 'Meta Pixel', meta.source));

  for (const widget of CHAT_WIDGETS) {
    const hit = chunkHas(chunks, widget.re);
    if (hit) items.push(evidence(`chat:${widget.id}`, widget.label, hit.source));
  }

  const cmps: string[] = [];
  for (const cmp of CMPS) {
    if (!cmp.re.test(markup)) continue;
    cmps.push(cmp.label);
    items.push(evidence(`cmp:${cmp.id}`, cmp.label, null));
  }

  let optOut: LegalRiskEvidence | null = null;
  for (const anchor of findAll(root, 'a')) {
    const href = attr(anchor, 'href') ?? '';
    const text = normalizedText(anchor);
    if (!isOptOut(text, href)) continue;
    optOut = evidence('opt_out', text || 'Opt-out link', href || null);
    items.push(optOut);
    break;
  }

  const trackerNames = items
    .filter((e) => e.signal.startsWith('tracker:') || e.signal.startsWith('chat:'))
    .map((e) => e.snippet);
  const foundTrackers = trackerNames.length > 0;
  const cmpText = cmps.length > 0 ? cmps.join(', ') : 'not found';
  const optText = optOut ? `found (“${optOut.snippet}”)` : 'not found';
  const lead = foundTrackers
    ? `Found third-party script signal: ${trackerNames.join(', ')}.`
    : 'No Google Analytics, Google Tag Manager, Meta Pixel, or listed chat-widget script was found in the fetched HTML.';

  return {
    id: 'trackers_and_consent',
    label: 'Third-party trackers and consent signals',
    // A tracker in the HTML is a review signal even when a CMP and an opt-out
    // link are also present: static HTML cannot show that the script waits
    // for consent. Absence of those scripts is the only clear result.
    status: foundTrackers ? 'warn' : 'pass',
    detail: `${lead} Cookie consent manager: ${cmpText}. California “Your Privacy Choices” or opt-out link: ${optText}. ${PRE_CONSENT_BLOCKING_LIMIT}`,
    evidence: items.slice(0, EVIDENCE_MAX),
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

function formConsent(root: ElementNode): LegalRiskSignal {
  const forms = findAll(root, 'form').filter(isLeadForm);
  if (forms.length === 0) {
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
    const boxes = walkElements(form).filter((el) =>
      el.tag === 'input' && (attr(el, 'type') ?? '').toLowerCase() === 'checkbox' && !isHiddenControl(el),
    );
    const explicit = boxes
      .map((box) => checkboxLabel(box, form, root))
      .find((label) => CONSENT_RE.test(label));
    if (explicit) {
      present.push(evidence('form_consent_present', explicit, source));
      return;
    }
    const weak = boxes.map((box) => checkboxLabel(box, form, root)).find((label) => label.length > 0);
    missing.push(evidence(
      'form_missing_consent',
      weak ? `Checkbox label is not an explicit consent statement: “${weak}”` : `Form ${index + 1} has no consent checkbox`,
      source,
    ));
  });

  const status: LegalRiskStatus = missing.length === 0 ? 'pass' : 'warn';
  const detail = missing.length === 0
    ? `${present.length} lead, contact, or email form${present.length === 1 ? '' : 's'} include a checkbox whose label states consent, agreement, or permission.`
    : `${missing.length} of ${forms.length} lead, contact, or email form${forms.length === 1 ? '' : 's'} ha${missing.length === 1 ? 's' : 've'} no explicit consent checkbox. A checkbox counts only when its label states consent, agreement, or permission.`;

  return {
    id: 'form_consent',
    label: 'Form consent checkboxes',
    status,
    detail,
    evidence: [...missing, ...present].slice(0, EVIDENCE_MAX),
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

function businessContact(root: ElementNode): LegalRiskSignal {
  const text = bodyText(root);
  const items: LegalRiskEvidence[] = [];

  const street = text.match(STREET_RE)?.[0] ?? text.match(PO_RE)?.[0];
  const addressEl = findAll(root, 'address').map((el) => normalizedText(el)).find((t) => STREET_RE.test(t) || PO_RE.test(t) || /\b\d{5}(?:-\d{4})?\b/.test(t));
  if (street || addressEl) items.push(evidence('contact:address', street || addressEl || 'Address', null));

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
  if (phone) items.push(evidence('contact:phone', phone.snippet, phone.source));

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
  if (email) items.push(evidence('contact:email', email.snippet, email.source));

  for (const anchor of findAll(root, 'a')) {
    const href = attr(anchor, 'href') ?? '';
    const label = normalizedText(anchor);
    if (!isContactLink(label, href)) continue;
    items.push(evidence('contact:page', label || 'Contact', href || null));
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

function testimonialsAndSuperlatives(root: ElementNode): LegalRiskSignal {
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
      items.push(evidence('testimonial:anonymous', quote, null));
      continue;
    }
    if (!isTestimonialContainer(el)) continue;
    if (isNameLike(line)) continue;
    unattributed += 1;
    items.push(evidence('testimonial:unattributed', quote, null));
  }

  const prose = claimText(root);
  const spans: { start: number; end: number }[] = [];
  let superlatives = 0;
  for (const pattern of SUPERLATIVES) {
    pattern.re.lastIndex = 0;
    for (const match of prose.matchAll(pattern.re)) {
      const start = match.index ?? 0;
      const end = start + match[0].length;
      if (spans.some((span) => start >= span.start && end <= span.end)) continue;
      spans.push({ start, end });
      superlatives += 1;
      items.push(evidence(`superlative:${pattern.id}`, snippetAround(prose, start, match[0].length), null));
    }
  }

  const notes: string[] = [];
  if (anonymous) notes.push(`${anonymous} testimonial${anonymous === 1 ? '' : 's'} attributed to Anonymous`);
  if (unattributed) notes.push(`${unattributed} testimonial container${unattributed === 1 ? '' : 's'} without a personal name`);
  if (superlatives) notes.push(`${superlatives} superlative phrase${superlatives === 1 ? '' : 's'}`);

  const rules = `Testimonial containers (and blockquotes that say Anonymous) are checked; ordinary blockquotes are not treated as testimonials. Superlative phrases: ${SUPERLATIVE_PHRASES}.`;
  const status: LegalRiskStatus = notes.length === 0 ? 'pass' : 'warn';
  const detail = status === 'pass'
    ? `No anonymous attribution, no testimonial container without a personal name, and no tracked superlative phrase in the HTML body. ${rules}`
    : `${notes.join('; ')}. Wording and attribution signals only — not a finding that a claim is false or that a law applies. ${rules}`;

  return {
    id: 'testimonials_and_superlatives',
    label: 'Testimonials and superlative claims',
    status,
    detail,
    evidence: items.slice(0, EVIDENCE_MAX),
  };
}

/**
 * Static-HTML legal-risk signals. Deterministic: no model call and no score.
 * Every signal quotes what the HTML contained or says that it was absent.
 */
export function analyzeLegalRisk(html: string): LegalRiskResult {
  const root = parseHtml(html ?? '');
  const signals = [
    policyLinks(root),
    trackersAndConsent(root),
    formConsent(root),
    businessContact(root),
    testimonialsAndSuperlatives(root),
  ];
  return {
    disclaimer: LEGAL_RISK_DISCLAIMER,
    signals,
    meta: {
      engine_version: LEGAL_RISK_VERSION,
      method: 'static_html_pattern_match',
    },
  };
}

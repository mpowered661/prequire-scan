// Shared URL checks for the legal-risk analyzer and the optional extra fetches.
// Placeholder hosts are the ones a form or footer should never point at.

const PLACEHOLDER_HOSTS = new Set(['example.com', 'example.org', 'example.net', 'localhost']);

export function canonicalUrl(raw: string): string {
  try {
    const url = new URL(raw);
    url.hash = '';
    url.search = '';
    const path = url.pathname.replace(/\/+$/, '') || '/';
    return `${url.origin}${path}`.toLowerCase();
  } catch {
    return raw.trim().toLowerCase();
  }
}

/** Absolute href whose host is a documentation placeholder, or a link that goes nowhere. */
export function isPlaceholderHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed || trimmed === '#') return true;
  if (/^javascript:/i.test(trimmed)) return true;
  let url: URL;
  try {
    url = new URL(trimmed, 'https://placeholder-check.invalid');
  } catch {
    return false;
  }
  // Relative links use the synthetic base. They are not placeholder hosts.
  if (url.hostname === 'placeholder-check.invalid') return false;
  const host = url.hostname.replace(/^www\./i, '').toLowerCase();
  return PLACEHOLDER_HOSTS.has(host);
}

export interface FormEmbed {
  provider: string;
  /** True when the URL is an iframe document we may GET. Script loaders are detected but not fetched. */
  fetchable: boolean;
}

/**
 * Form-provider iframe or embed script. Chat widgets on the same companies
 * are intentionally absent: those are tracker signals, not form bodies.
 */
export function classifyFormEmbed(raw: string): FormEmbed | null {
  let url: URL;
  try {
    url = new URL(raw, 'https://form-check.invalid');
  } catch {
    return null;
  }
  if (url.hostname === 'form-check.invalid') return null;
  const host = url.hostname.toLowerCase();
  const path = url.pathname;

  if (host === 'api.leadconnectorhq.com' && path.startsWith('/widget/form/')) {
    return { provider: 'LeadConnector', fetchable: true };
  }
  if (host === 'link.msgsndr.com' && /\/form_embed\.js/i.test(path)) {
    return { provider: 'LeadConnector', fetchable: false };
  }
  if (host === 'js.hsforms.net') return { provider: 'HubSpot', fetchable: true };
  if (host === 'form.jotform.com' || host.endsWith('.jotform.com')) {
    return { provider: 'Jotform', fetchable: true };
  }
  if (host === 'form.typeform.com' || host.endsWith('.typeform.com')) {
    return { provider: 'Typeform', fetchable: true };
  }
  if (host === 'docs.google.com' && path.startsWith('/forms')) {
    return { provider: 'Google Forms', fetchable: true };
  }
  return null;
}

export function isFetchableFormEmbedUrl(raw: string): boolean {
  return classifyFormEmbed(raw)?.fetchable === true;
}

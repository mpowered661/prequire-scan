// A visitor's email never travels in a scanner URL (owner decision 2026-12-09, T20 option A).
// URLs end up in server logs, browser history and Referer headers. The emailed report is sent
// only after the visitor confirms in the consented form on the results page (EmailReportForm).

/** Query parameters the entry page forwards to the results page. Deliberately no `email`. */
export const PASSTHROUGH = ['name', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;

/** The search string without any `email` parameter, or null when there was none to remove. */
export function withoutEmail(search: string): string | null {
  const params = new URLSearchParams(search);
  if (!params.has('email')) return null;
  params.delete('email');
  const rest = params.toString();
  return rest ? `?${rest}` : '';
}

/** Remove a stray `email` parameter (old links) from the address bar without reloading. */
export function stripEmailFromAddressBar(): void {
  if (typeof window === 'undefined') return;
  const next = withoutEmail(window.location.search);
  if (next === null) return;
  window.history.replaceState(window.history.state, '', window.location.pathname + next + window.location.hash);
}

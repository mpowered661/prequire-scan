// Booking link for "Book a 30-minute call". The URL comes only from the public env
// var NEXT_PUBLIC_BOOKING_URL (set by the owner in Vercel; see
// docs/BOOKING-LINK-OWNER-STEPS.md). It is accepted only as https on a HighLevel
// booking host. Anything else returns null, and the link is not rendered.
//
// Allowed hosts:
// - leadconnectorhq.com and its subdomains. This is HighLevel's LeadConnector
//   domain, where calendar links live unless a branded domain is set.
// - Exact hostnames listed in NEXT_PUBLIC_BOOKING_HOSTS (comma-separated). This is
//   for a branded domain set as the HighLevel API Domain, such as book.example.com.
// The path is not checked. HighLevel documents the link as the API Domain plus the
// calendar's slug, not as a fixed path.
const GHL_BOOKING_DOMAINS = ['leadconnectorhq.com'];

export function bookingUrl(raw: string | undefined, extraHosts?: string): string | null {
  const value = raw?.trim();
  if (!value) return null;

  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;

  const host = u.hostname.toLowerCase();
  const listed = (extraHosts ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  const allowed =
    GHL_BOOKING_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`)) || listed.includes(host);

  return allowed ? u.toString() : null;
}

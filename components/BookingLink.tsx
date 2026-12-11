import { bookingUrl } from '@/lib/bookingLink';

// "Book a 30-minute call" next step on the /scan results page. Renders nothing unless
// NEXT_PUBLIC_BOOKING_URL is a valid HighLevel booking link. The props exist for
// tests; in the app they default to the build-time public env values.
export function BookingLink({
  url = process.env.NEXT_PUBLIC_BOOKING_URL,
  hosts = process.env.NEXT_PUBLIC_BOOKING_HOSTS,
}: {
  url?: string;
  hosts?: string;
}) {
  const href = bookingUrl(url, hosts);
  if (!href) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-block border border-slate-500 hover:border-slate-300 text-slate-100 font-semibold rounded-xl px-5 py-2.5 text-sm text-center transition-colors"
    >
      Book a 30-minute call with Prequire<span className="font-normal text-slate-300"> (opens in a new tab)</span>
    </a>
  );
}

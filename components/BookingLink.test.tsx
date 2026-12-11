// "Book a 30-minute call" link on the /scan results page. Its URL comes only from
// NEXT_PUBLIC_BOOKING_URL; anything unset or not an https link on an allowed
// HighLevel booking host renders nothing.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { BookingLink } from '@/components/BookingLink';
import { bookingUrl } from '@/lib/bookingLink';

const VALID = 'https://api.leadconnectorhq.com/widget/booking/AbC123xyz';

describe('bookingUrl', () => {
  it('returns null when the variable is absent or blank', () => {
    expect(bookingUrl(undefined)).toBeNull();
    expect(bookingUrl('')).toBeNull();
    expect(bookingUrl('   ')).toBeNull();
  });

  it.each([
    ['not a URL', 'book a call'],
    ['http, not https', 'http://api.leadconnectorhq.com/widget/booking/AbC123xyz'],
    ['javascript: scheme', 'javascript:alert(1)'],
    ['host not allowed', 'https://calendly.com/someone/30min'],
    ['lookalike suffix', 'https://leadconnectorhq.com.evil.example/widget/booking/x'],
    ['lookalike prefix', 'https://evilleadconnectorhq.com/widget/booking/x'],
    ['credentials in URL', 'https://user:pass@api.leadconnectorhq.com/widget/booking/x'],
    ['non-default port', 'https://api.leadconnectorhq.com:8443/widget/booking/x'],
    ['custom domain not listed', 'https://book.example.com/widget/booking/x'],
  ])('returns null for an invalid value: %s', (_why, raw) => {
    expect(bookingUrl(raw)).toBeNull();
  });

  it('accepts https on leadconnectorhq.com and its subdomains', () => {
    expect(bookingUrl(VALID)).toBe(VALID);
    expect(bookingUrl('https://link.leadconnectorhq.com/widget/booking/x')).toBe('https://link.leadconnectorhq.com/widget/booking/x');
  });

  it('accepts a custom domain only when it is listed in NEXT_PUBLIC_BOOKING_HOSTS', () => {
    const custom = 'https://book.example.com/widget/booking/x';
    expect(bookingUrl(custom, 'book.example.com')).toBe(custom);
    expect(bookingUrl(custom, ' other.example.com , BOOK.example.com ')).toBe(custom);
    expect(bookingUrl(custom, 'example.com')).toBeNull(); // exact host, not a suffix
  });
});

describe('BookingLink', () => {
  it('renders nothing when the URL is absent', () => {
    expect(renderToStaticMarkup(<BookingLink url={undefined} />)).toBe('');
  });

  it('renders nothing when the URL is invalid', () => {
    expect(renderToStaticMarkup(<BookingLink url="http://api.leadconnectorhq.com/widget/booking/x" />)).toBe('');
    expect(renderToStaticMarkup(<BookingLink url="https://calendly.com/someone/30min" />)).toBe('');
  });

  it('renders a descriptive link that announces it opens in a new tab when the URL is valid', () => {
    const html = renderToStaticMarkup(<BookingLink url={VALID} />);
    expect(html).toContain(`href="${VALID}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    const text = html.replace(/<[^>]+>/g, '');
    expect(text).toBe('Book a 30-minute call with Prequire (opens in a new tab)');
  });
});

describe('/scan results page', () => {
  it('places the booking link in the next-step area, beside the fix link', () => {
    const src = readFileSync(path.join(process.cwd(), 'app/scan/page.tsx'), 'utf8');
    expect(src).toMatch(/<FixGapsLink href=\{fix\} \/>\s*<BookingLink \/>/);
  });
});

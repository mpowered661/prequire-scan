import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PASSTHROUGH, withoutEmail } from './urlPrivacy';

// Owner decision 2026-12-09 (T20, option A): a visitor's email never travels in a scanner URL.
// The report is sent only after the visitor confirms in the consented form on the results page.

describe('withoutEmail', () => {
  it('removes email and keeps every other parameter in order', () => {
    expect(withoutEmail('?url=https%3A%2F%2Fa.example%2F&email=x%40y.co&utm_source=s')).toBe('?url=https%3A%2F%2Fa.example%2F&utm_source=s');
  });
  it('removes every email parameter, including empty and repeated ones', () => {
    expect(withoutEmail('?email=a%40b.co&url=u&email=&email=c%40d.co')).toBe('?url=u');
  });
  it('returns an empty search when email was the only parameter', () => {
    expect(withoutEmail('?email=a%40b.co')).toBe('');
  });
  it('returns null when there is nothing to remove, so the address bar is left alone', () => {
    expect(withoutEmail('?url=u&utm_source=s')).toBeNull();
    expect(withoutEmail('')).toBeNull();
  });
  it('matches the parameter name exactly (does not touch e.g. email_hint)', () => {
    expect(withoutEmail('?email_hint=1&url=u')).toBeNull();
  });
});

describe('PASSTHROUGH', () => {
  it('never forwards email to the results page', () => {
    expect(PASSTHROUGH as readonly string[]).not.toContain('email');
  });
});

describe('scanner pages do not read an email URL parameter', () => {
  const read = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');
  for (const page of ['app/page.tsx', 'app/overview/page.tsx', 'app/scan/page.tsx']) {
    it(`${page} has no get('email') and no local passthrough list`, () => {
      const src = read(page);
      expect(src).not.toMatch(/get\(\s*['"]email['"]\s*\)/);
      expect(src).not.toMatch(/const PASSTHROUGH\s*=/);
    });
  }
  it('the results page no longer sends a report without the confirmation form', () => {
    expect(read('app/overview/page.tsx')).not.toMatch(/requestHomepageReport/);
    expect(read('app/scan/page.tsx')).not.toMatch(/public-audit\.php/);
  });
});

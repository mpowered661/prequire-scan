import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { LegalLinks } from '@/components/LegalLinks';
import { EmailReportForm } from '@/components/EmailReportForm';
import { PRIVACY_POLICY_URL, TERMS_OF_SERVICE_URL } from '@/lib/legal';

const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), 'utf8');

function hrefs(html: string): string[] {
  return [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
}

describe('LegalLinks', () => {
  it('links the verified privacy policy and terms of service', () => {
    const html = renderToStaticMarkup(<LegalLinks />);
    expect(hrefs(html)).toEqual([PRIVACY_POLICY_URL, TERMS_OF_SERVICE_URL]);
    expect(html).toContain('Privacy Policy');
    expect(html).toContain('Terms of Service');
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(PRIVACY_POLICY_URL).toBe('https://prequire.ai/privacy/');
    expect(TERMS_OF_SERVICE_URL).toBe('https://prequire.ai/terms/');
  });
});

describe('privacy and terms placement', () => {
  it('puts the links in the site footer', () => {
    const src = read('app/layout.tsx');
    expect(src).toMatch(/<footer[\s\S]*<LegalLinks/);
  });

  it('puts the links next to the report email form, including after a request is saved', () => {
    const src = read('components/EmailReportForm.tsx');
    expect(src).toMatch(/id="report-email-consent"[\s\S]*<LegalLinks label="Report email policies"/);
    expect(src).toMatch(/Report requested[\s\S]*<LegalLinks label="Report email policies"/);
    const html = renderToStaticMarkup(
      <EmailReportForm url="https://example.com" score={40} surface="scan" />,
    );
    expect(hrefs(html)).toEqual([PRIVACY_POLICY_URL, TERMS_OF_SERVICE_URL]);
    expect(html).toContain('By submitting, you agree to receive this report by email');
  });
});

describe('landing page URL field', () => {
  it('has a label tied to the input, not only a placeholder', () => {
    const src = read('app/page.tsx');
    expect(src).toMatch(/<label htmlFor="site-url"[^>]*>\s*Website URL\s*<\/label>/);
    expect(src).toMatch(/<input[^>]*id="site-url"/);
  });
});

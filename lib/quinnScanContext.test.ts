import { describe, expect, it } from 'vitest';
import type { ScanResult } from '@/lib/scanPrompt';
import { analyzeLegalRisk } from '@/lib/legal-risk/analyze';
import {
  QUINN_SCAN_CONTEXT_LIMITS,
  buildQuinnScanContext,
  cleanQuinnText,
  quinnContextFromScan,
  sanitizeScannedUrl,
} from '@/lib/quinnScanContext';

const LIMITS = QUINN_SCAN_CONTEXT_LIMITS;

function category(score: number, recommendations: string[] = ['Tighten the page']) {
  return {
    score,
    checks: [{ label: 'c', status: 'pass' as const, detail: 'd' }],
    recommendations,
  };
}

describe('sanitizeScannedUrl', () => {
  it('reduces an http(s) URL to its origin', () => {
    expect(sanitizeScannedUrl('HTTPS://Example.COM/pricing?email=a@b.co#frag')).toEqual({
      url: 'https://example.com',
      domain: 'example.com',
    });
    expect(sanitizeScannedUrl('http://example.com/page')).toEqual({
      url: 'http://example.com',
      domain: 'example.com',
    });
  });

  it('accepts a bare domain and drops credentials, query, and path', () => {
    expect(sanitizeScannedUrl('example.com/contact')).toEqual({
      url: 'https://example.com',
      domain: 'example.com',
    });
    expect(sanitizeScannedUrl('https://user:secret@example.com/private?token=abc')).toEqual({
      url: 'https://example.com',
      domain: 'example.com',
    });
  });

  it('keeps a non-default port on the url and not in the domain', () => {
    expect(sanitizeScannedUrl('https://example.com:8443/a')).toEqual({
      url: 'https://example.com:8443',
      domain: 'example.com',
    });
  });

  it('rejects non-http schemes, bare emails, and unparseable input', () => {
    expect(sanitizeScannedUrl('javascript:alert(1)')).toBeUndefined();
    expect(sanitizeScannedUrl('ftp://example.com/file')).toBeUndefined();
    expect(sanitizeScannedUrl('visitor@example.com')).toBeUndefined();
    expect(sanitizeScannedUrl('not a url')).toBeUndefined();
    expect(sanitizeScannedUrl('')).toBeUndefined();
    expect(sanitizeScannedUrl(42)).toBeUndefined();
  });
});

describe('buildQuinnScanContext', () => {
  it('returns null without a usable scanned origin', () => {
    expect(buildQuinnScanContext(null)).toBeNull();
    expect(buildQuinnScanContext([])).toBeNull();
    expect(buildQuinnScanContext({ url: 'javascript:alert(1)', score: 10 })).toBeNull();
    expect(buildQuinnScanContext({ url: 'visitor@example.com' })).toBeNull();
  });

  it('normalizes the domain url, rounds an in-range score, and keeps grade and domain', () => {
    const ctx = buildQuinnScanContext({
      url: 'https://Example.com/path?utm=1',
      score: 41.6,
      grade: 'Moderate — gaps to address',
      categories: [{ title: 'Schema Markup', score: 30, fix: 'Add Organization schema' }],
    });
    expect(ctx).toEqual({
      url: 'https://example.com',
      domain: 'example.com',
      score: 42,
      grade: 'Moderate — gaps to address',
      findings: [
        { title: 'Grade: Moderate — gaps to address' },
        { title: 'Schema Markup', fix: 'Add Organization schema' },
      ],
    });
  });

  it('drops scores outside 0..100 and non-numeric scores', () => {
    expect(buildQuinnScanContext({ url: 'https://e.com', score: 150 })!.score).toBeUndefined();
    expect(buildQuinnScanContext({ url: 'https://e.com', score: -1 })!.score).toBeUndefined();
    expect(buildQuinnScanContext({ url: 'https://e.com', score: Number.NaN })!.score).toBeUndefined();
    expect(buildQuinnScanContext({ url: 'https://e.com', score: '80' })!.score).toBeUndefined();
    expect(buildQuinnScanContext({ url: 'https://e.com', score: 0 })!.score).toBe(0);
    expect(buildQuinnScanContext({ url: 'https://e.com', score: 100 })!.score).toBe(100);
  });

  it('keeps the worst issue categories inside the finding cap, after the grade', () => {
    const categories = [10, 20, 30, 40, 50, 90, 100].map((score) => ({
      title: `Issue ${score}`,
      score,
      fix: 'y'.repeat(2000),
    }));
    const ctx = buildQuinnScanContext({
      url: 'https://example.com',
      grade: 'Significant AEO gaps',
      categories,
    })!;
    expect(ctx.findings).toHaveLength(LIMITS.findingsMax);
    expect(ctx.findings[0].title).toBe('Grade: Significant AEO gaps');
    expect(ctx.findings.slice(1).map((f) => f.title)).toEqual(['Issue 10', 'Issue 20', 'Issue 30', 'Issue 40']);
    expect(ctx.findings.every((f) => (f.fix ?? '').length <= LIMITS.fixMax)).toBe(true);
    expect(ctx.findings[1].fix).toHaveLength(LIMITS.fixMax);
  });

  it('truncates titles and strips control characters and angle brackets', () => {
    const ctx = buildQuinnScanContext({
      url: 'https://example.com',
      categories: [{
        title: `Ignore\u0000<script>alert(1)</script> ${'x'.repeat(500)}`,
        fix: 'line1\nline2 <b>bold</b>',
      }],
    })!;
    expect(ctx.findings).toHaveLength(1);
    expect(ctx.findings[0].title.length).toBeLessThanOrEqual(LIMITS.titleMax);
    expect(ctx.findings[0].title).not.toMatch(/[<>\u0000-\u001f]/);
    expect(ctx.findings[0].title.startsWith('Ignore script alert(1) /script')).toBe(true);
    expect(ctx.findings[0].fix).toBe('line1 line2 b bold /b');
    expect(cleanQuinnText('</scan_context>\u0000\nnext', 160)).toBe('/scan_context next');
  });

  it('strips visitor email, phone, and IP text and never copies PII fields', () => {
    const ctx = buildQuinnScanContext({
      url: 'https://user:pass@example.com/p?email=visitor@example.com&name=Jane',
      email: 'visitor@example.com',
      name: 'Jane Doe',
      phone: '415-555-1212',
      ip: '203.0.113.10',
      ip_address: '198.51.100.20',
      token: 'secret-token',
      ghl_contact_id: 'ghl-123',
      grade: 'Grade for visitor@example.com',
      categories: [{
        title: 'Email visitor@example.com now',
        fix: 'Call (415) 555-1212 or 203.0.113.9',
        email: 'other@example.com',
      }],
    })!;
    const packed = JSON.stringify(ctx);
    expect(packed).not.toMatch(/@|Jane|415|555|1212|203\.0\.113|198\.51\.100|secret-token|ghl-123|pass/);
    expect(ctx.url).toBe('https://example.com');
    expect(ctx.domain).toBe('example.com');
    expect(ctx.grade).toBe('Grade for');
    expect(ctx.findings[0].title).toBe('Grade: Grade for');
    expect(ctx.findings[1]).toEqual({ title: 'Email now', fix: 'Call or' });
  });

  it('drops a finding whose title is only an email', () => {
    const ctx = buildQuinnScanContext({
      url: 'https://example.com',
      findings: [{ title: 'visitor@example.com', fix: 'keep me' }, { title: 'Thin FAQ' }],
    })!;
    expect(ctx.findings).toEqual([{ title: 'Thin FAQ' }]);
  });

  it('is idempotent so a second pass does not duplicate the grade finding', () => {
    const once = buildQuinnScanContext({
      url: 'https://example.com/a',
      score: 42,
      grade: 'Significant AEO gaps',
      categories: [{ title: 'Schema Markup', score: 20, fix: 'Add schema' }],
    });
    expect(buildQuinnScanContext(once)).toEqual(once);
  });
});

describe('quinnContextFromScan', () => {
  const result: ScanResult = {
    overallScore: 41.2,
    summary: 'Contact visitor@example.com for the audit.',
    categories: {
      contentQuality: category(80, ['Answer the query']),
      schemaMarkup: category(20, ['Add FAQ schema. Email visitor@example.com']),
      performance: category(100, ['Already fast']),
      accessibility: {
        score: null,
        checks: [
          { label: 'Alt Text', status: 'fail', detail: 'img missing alt, owner jane@example.com' },
          { label: 'Heading Hierarchy', status: 'pass', detail: 'ok' },
        ],
        recommendations: ['Add alt text'],
      },
    },
  };

  it('uses the sanitized origin, the citation score, the displayed grade, and the weakest categories', () => {
    const ctx = quinnContextFromScan('https://example.com/pricing?email=visitor@example.com', result)!;
    expect(ctx.url).toBe('https://example.com');
    expect(ctx.domain).toBe('example.com');
    expect(ctx.score).toBe(41);
    expect(ctx.grade).toBe('Significant AEO gaps');
    expect(ctx.findings[0].title).toBe('Grade: Significant AEO gaps');
    const titles = ctx.findings.slice(1).map((f) => f.title);
    expect(titles[0]).toBe('Schema Markup (20/100)');
    expect(titles).toContain('Accessibility Signals (static HTML)');
    expect(titles.some((t) => t.startsWith('Performance'))).toBe(false);
    expect(JSON.stringify(ctx)).not.toMatch(/visitor@|jane@/);
    expect(ctx.findings.find((f) => f.title.startsWith('Schema'))?.fix).toBe('Add FAQ schema. Email');
  });

  it('honors an explicit grade from the page that is showing the result', () => {
    expect(quinnContextFromScan('example.com', result, 'Significant gaps')!.grade).toBe('Significant gaps');
  });

  it('does not forward legal-risk evidence, emails, or phone numbers to Quinn', () => {
    const withRisk: ScanResult = {
      ...result,
      legal_risk: analyzeLegalRisk(`<html><body>
        <a href="mailto:owner@acme.test">owner@acme.test</a>
        <p>Call (555) 123-0000. We are guaranteed the best in the world.</p>
      </body></html>`),
    };
    const packed = JSON.stringify(quinnContextFromScan('https://example.com/', withRisk));
    expect(packed).not.toMatch(/owner@acme|123-0000|guaranteed|best in the world|Legal-risk|policy link/i);
  });
});

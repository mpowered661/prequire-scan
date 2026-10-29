import { describe, expect, it, vi } from 'vitest';
import nextConfig, { NOINDEX_HEADER, PROSPECT_REPORT_ROUTES } from '@/next.config';
import { REPORT_ROBOTS } from '@/lib/reportRobots';

vi.mock('@/lib/supabase/scanResults', () => ({ getScanResult: vi.fn() }));
vi.mock('@/lib/supabase/readinessChecks', () => ({ getReadinessCheck: vi.fn() }));

describe('noindex scope for prospect report pages', () => {
  it('sends X-Robots-Tag only on /report and /readiness, never on marketing pages', async () => {
    const rules = await nextConfig.headers!();
    expect(rules.map((r) => r.source)).toEqual(['/report/:path*', '/readiness/:path*']);
    for (const r of rules) expect(r.headers).toEqual([{ key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' }]);
    for (const marketing of ['/', '/overview', '/scan']) {
      const hit = PROSPECT_REPORT_ROUTES.some((s) => marketing === s || marketing.startsWith(s.replace(':path*', '')));
      expect(hit, `marketing page ${marketing} must stay indexable`).toBe(false);
    }
    expect(NOINDEX_HEADER.value).toContain('noindex');
  });

  it('report metadata is noindex whether or not the report exists', async () => {
    const { getScanResult } = await import('@/lib/supabase/scanResults');
    const { generateMetadata } = await import('@/app/report/[scan_id]/page');
    const params = Promise.resolve({ scan_id: 'x' });
    vi.mocked(getScanResult).mockResolvedValueOnce(null as never);
    expect((await generateMetadata({ params })).robots, 'missing report').toEqual(REPORT_ROBOTS);
    vi.mocked(getScanResult).mockResolvedValueOnce({ url: 'https://example.com/', overall_score: 40 } as never);
    expect((await generateMetadata({ params })).robots, 'found report').toEqual(REPORT_ROBOTS);
  });

  it('readiness metadata is noindex for a missing check', async () => {
    const { getReadinessCheck } = await import('@/lib/supabase/readinessChecks');
    const { generateMetadata } = await import('@/app/readiness/[check_id]/page');
    vi.mocked(getReadinessCheck).mockResolvedValueOnce(null as never);
    expect((await generateMetadata({ params: Promise.resolve({ check_id: 'x' }) })).robots).toEqual(REPORT_ROBOTS);
  });

  it('robots metadata is noindex, nofollow, noarchive', () => {
    expect(REPORT_ROBOTS).toEqual({ index: false, follow: false, noarchive: true });
  });
});

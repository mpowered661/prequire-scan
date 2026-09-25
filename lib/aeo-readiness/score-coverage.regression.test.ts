// Prospect-safety regression: a readiness score must not travel without the
// coverage qualification that makes it readable.
//
// Origin: the Wrenne pilot (2026-09-25). 12 of 14 crawler checks were
// undeterminable -- 14% coverage -- and the report still carried
// aeo_readiness_score: 100 as a bare number. computeScore excludes undeterminable
// results from BOTH sides of its ratio by design, so "100" meant "100% of the 2
// signals we could determine", not "ready". The scoreSurface guard already
// existed but was applied only inside two web pages, so every other consumer
// (exports, briefs, the Opportunity Engine) saw an unqualified 100.
import { describe, it, expect } from 'vitest';
import { scoreSurface, LOW_COVERAGE_THRESHOLD } from './score-surface';
import { computeScore } from './scoring';
import type { ReportSummary, CrawlerResult, CrawlerDefinition } from './types';

function summary(total: number, undeterminable: number): ReportSummary {
  return {
    total_crawlers_tested: total,
    accessible: total - undeterminable,
    partial: 0,
    blocked: 0,
    undeterminable,
    primary_blocker: 'waf',
    by_purpose: {} as ReportSummary['by_purpose'],
  } as ReportSummary;
}

describe('score cannot be read as readiness without coverage', () => {
  it('reproduces the Wrenne shape: a perfect score on 14% coverage', () => {
    // Two determinable crawlers, both accessible, twelve undeterminable.
    const results = [
      { crawler_name: 'GPTBot', overall_status: 'accessible' },
      { crawler_name: 'CCBot', overall_status: 'accessible' },
      ...Array.from({ length: 12 }, (_, i) => ({
        crawler_name: 'Bot' + i, overall_status: 'undeterminable',
      })),
    ] as unknown as CrawlerResult[];
    const defs = results.map((r) => ({
      name: (r as CrawlerResult).crawler_name, tier: 'critical',
    })) as unknown as CrawlerDefinition[];

    // The score itself is still 100 -- that contract is intentional and unchanged.
    expect(computeScore(results, defs)).toBe(100);

    // What must never be absent is the qualification.
    const s = scoreSurface(summary(14, 12));
    expect(s.state).toBe('low_coverage');
    if (s.state === 'low_coverage') {
      expect(s.determinable).toBe(2);
      expect(s.undeterminable).toBe(12);
      expect(s.total).toBe(14);
      expect(s.determinable / s.total).toBeLessThan(LOW_COVERAGE_THRESHOLD);
    }
  });

  it('every freshly built report carries its score_surface', async () => {
    // The field is what stops a bare score reaching a prospect-facing surface.
    const src = await import('node:fs').then((fs) =>
      fs.readFileSync('lib/aeo-readiness/report-builder.ts', 'utf8'));
    expect(src).toContain('score_surface: scoreSurface(summary)');
  });

  it('distinguishes full, reduced and low coverage', () => {
    expect(scoreSurface(summary(14, 0)).state).toBe('clean');
    expect(scoreSurface(summary(14, 3)).state).toBe('reduced');   // 79% determinable
    expect(scoreSurface(summary(14, 12)).state).toBe('low_coverage');
  });

  it('a report predating the coverage concept is marked legacy, not clean', () => {
    const legacy = { total_crawlers_tested: 14 } as unknown as ReportSummary;
    expect(scoreSurface(legacy).state).toBe('legacy');
  });
});

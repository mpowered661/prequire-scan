import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Source pin: the edge firewall answers an over-limit POST /api/scan with a plain HTTP 429,
// not the NDJSON stream. The page must say so (and announce it) instead of stopping silently.
const src = readFileSync(path.join(process.cwd(), 'app/scan/page.tsx'), 'utf8');

describe('scan page handles the firewall rate limit', () => {
  it('checks the response status before reading the stream', () => {
    const fetchAt = src.indexOf("fetch('/api/scan'");
    const readerAt = src.indexOf('getReader()', fetchAt);
    const statusAt = src.indexOf('res.status === 429', fetchAt);
    expect(fetchAt).toBeGreaterThan(-1);
    expect(statusAt).toBeGreaterThan(fetchAt);
    expect(statusAt).toBeLessThan(readerAt);
    expect(src.slice(fetchAt, readerAt)).toMatch(/!res\.ok/);
  });

  it('tells the visitor to wait, in plain words', () => {
    expect(src).toMatch(/Too many scans from your connection\. Please wait 10 minutes and try again\./);
  });

  it('announces errors to screen readers', () => {
    expect(src).toMatch(/\{error && <p role="alert"/);
  });
});

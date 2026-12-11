import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// WCAG 2.3.3 / operator rule 12: the scroll to results must not animate when the visitor asks for reduced motion.
const src = readFileSync(path.join(process.cwd(), 'app/scan/page.tsx'), 'utf8');

describe('/scan scroll to results', () => {
  it('uses smooth scrolling only when prefers-reduced-motion is not set', () => {
    expect(src).toMatch(/matchMedia\('\(prefers-reduced-motion: reduce\)'\)/);
    expect(src).not.toMatch(/scrollIntoView\(\{ behavior: 'smooth' \}\)/);
  });
});

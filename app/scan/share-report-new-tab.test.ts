import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// WCAG 2.2 (3.2.5 advisory; 2.4.4 link purpose): "Share this report" opens a new tab and must say
// so, the same way the booking link does on feat/booking-link. The arrow glyph is decorative.
const src = readFileSync(path.join(process.cwd(), 'app/scan/page.tsx'), 'utf8');

describe('/scan Share this report link', () => {
  it('says visibly and programmatically that it opens in a new tab', () => {
    expect(src).toMatch(/Share this report<span className="font-normal"> \(opens in a new tab\)<\/span>/);
  });

  it('hides the decorative arrow from assistive technology', () => {
    expect(src).toMatch(/<span aria-hidden="true"> ↗<\/span>/);
  });

  it('still opens in a new tab safely', () => {
    expect(src).toMatch(/target="_blank"\s+rel="noopener noreferrer"/);
  });
});

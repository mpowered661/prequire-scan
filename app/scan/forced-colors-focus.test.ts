import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// WCAG 2.2 AA (2.4.7 Focus Visible) under forced colours: the /scan text fields show focus only by
// changing border colour, and forced colours repaint borders, so the cue disappears. The gate's
// forced-colours pass found no outline on either field. Tailwind v4's outline-hidden keeps the
// normal look but draws a 2px outline in (forced-colors: active); outline-none draws nothing.
const page = readFileSync(path.join(process.cwd(), 'app/scan/page.tsx'), 'utf8');
const form = readFileSync(path.join(process.cwd(), 'components/EmailReportForm.tsx'), 'utf8');

const classOf = (src: string, id: string) => {
  const m = src.match(new RegExp(`id="${id}"[\\s\\S]*?className="([^"]*)"`));
  expect(m).not.toBeNull();
  return m![1];
};

describe('/scan text fields keep a focus outline in forced colours', () => {
  it.each([
    ['URL field', page, 'scan-url'],
    ['email field', form, 'report-email'],
  ])('%s uses focus:outline-hidden, not focus:outline-none', (_name, src, id) => {
    const cls = classOf(src as string, id as string);
    expect(cls).not.toMatch(/focus:outline-none/);
    expect(cls).toMatch(/focus:outline-hidden/);
  });
});

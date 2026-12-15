import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Source pin: the /scan URL field needs an accessible name. A placeholder is not a name.
const src = readFileSync(path.join(process.cwd(), 'app/scan/page.tsx'), 'utf8');

describe('scan page URL field accessibility', () => {
  it('names the URL input with a label or aria-label, not the placeholder alone', () => {
    const placeholder = 'placeholder="https://yoursite.com/page"';
    const placeholderAt = src.indexOf(placeholder);
    const start = src.lastIndexOf('<input', placeholderAt);
    const end = src.indexOf('/>', placeholderAt);
    expect(placeholderAt).toBeGreaterThan(-1);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(placeholderAt);
    const tag = src.slice(start, end + 2);

    const ariaLabel = tag.match(/\baria-label="([^"]*)"/);
    const id = tag.match(/\bid="([^"]+)"/);
    const label = id
      ? src.match(new RegExp(`<label\\b[^>]*\\bhtmlFor="${id[1]}"[^>]*>([\\s\\S]*?)</label>`))
      : null;

    const ariaName = ariaLabel?.[1].trim() ?? '';
    const labelName = label?.[1].replace(/<[^>]+>/g, '').trim() ?? '';
    const namedByAria = ariaName.length > 0;
    const namedByLabel = id !== null && label !== null && labelName.length > 0;

    expect(namedByAria || namedByLabel).toBe(true);

    const accessibleName = namedByAria ? ariaName : labelName;
    expect(accessibleName).toBe('Website URL');
    expect(accessibleName).not.toBe('https://yoursite.com/page');
    expect(tag).toMatch(/placeholder="https:\/\/yoursite\.com\/page"/);
  });
});

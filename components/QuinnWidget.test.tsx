// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { QuinnWidget } from '@/components/QuinnWidget';
import { FixGapsLink } from '@/components/FixGapsLink';
import { buildQuinnScanContext, type QuinnScanContext } from '@/lib/quinnScanContext';
import { openQuinnWidget, QUINN_WIDGET_SRC, releaseQuinnWidget } from '@/lib/quinnWidget';

const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), 'utf8');

function scripts(): HTMLScriptElement[] {
  return [...document.querySelectorAll('script')].filter((node) => node.getAttribute('src') === QUINN_WIDGET_SRC);
}

function context(over: Record<string, unknown> = {}): QuinnScanContext {
  return buildQuinnScanContext({
    url: 'https://example.com/pricing',
    score: 42,
    grade: 'Significant AEO gaps',
    categories: [{ title: 'Schema Markup', score: 20, fix: 'Add schema' }],
    ...over,
  })!;
}

function mountHost(clicks: { n: number }) {
  const host = document.createElement('div');
  host.id = 'quinn-widget-host';
  const shadow = host.attachShadow({ mode: 'open' });
  const panel = document.createElement('div');
  panel.id = 'panel';
  panel.className = 'hidden';
  const bubble = document.createElement('button');
  bubble.id = 'bubble';
  bubble.addEventListener('click', () => {
    clicks.n += 1;
    panel.classList.remove('hidden');
  });
  shadow.append(panel, bubble);
  document.body.append(host);
  return { host, panel, bubble };
}

describe('Quinn widget embed', () => {
  let root: Root;
  let container: HTMLDivElement;

  beforeEach(() => {
    const happy = (window as unknown as { happyDOM?: { settings: { handleDisabledFileLoadingAsSuccess: boolean } } }).happyDOM;
    if (happy) happy.settings.handleDisabledFileLoadingAsSuccess = true;
    document.body.innerHTML = '';
    releaseQuinnWidget();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    releaseQuinnWidget();
    document.body.innerHTML = '';
    for (const script of scripts()) script.remove();
  });

  it('loads the widget script and publishes sanitized scan context', async () => {
    const ctx = context();
    await act(async () => {
      root.render(<QuinnWidget context={ctx} />);
    });
    expect(scripts()).toHaveLength(1);
    expect(scripts()[0].async).toBe(true);
    expect(scripts()[0].getAttribute('data-prequire-widget')).toBe('');
    expect(window.PrequireQuinn?.scanContext).toEqual(ctx);
  });

  it('does not inject a second script when the result changes or the page remounts', async () => {
    await act(async () => {
      root.render(<QuinnWidget context={context()} />);
    });
    await act(async () => {
      root.render(<QuinnWidget context={context({ score: 80, grade: 'Strong AEO readiness' })} />);
    });
    expect(scripts()).toHaveLength(1);
    expect(window.PrequireQuinn?.scanContext?.score).toBe(80);
    expect(window.PrequireQuinn?.scanContext?.grade).toBe('Strong AEO readiness');

    await act(async () => root.unmount());
    expect(window.PrequireQuinn?.scanContext).toBeUndefined();

    root = createRoot(container);
    await act(async () => {
      root.render(<QuinnWidget context={context({ score: 11 })} />);
    });
    expect(scripts()).toHaveLength(1);
    expect(window.PrequireQuinn?.scanContext?.score).toBe(11);
  });

  it('clears scan context when the result goes away', async () => {
    await act(async () => {
      root.render(<QuinnWidget context={context()} />);
    });
    await act(async () => {
      root.render(<QuinnWidget context={null} />);
    });
    expect(window.PrequireQuinn?.scanContext).toBeUndefined();
    expect(scripts()).toHaveLength(1);
  });

  it('strips visitor email out of the context it publishes', async () => {
    const dirty = {
      url: 'https://example.com/a?email=visitor@example.com',
      domain: 'example.com',
      score: 10,
      grade: 'Weak visitor@example.com',
      findings: [{ title: 'Email visitor@example.com', fix: 'Call (415) 555-1212' }],
    } as QuinnScanContext;
    await act(async () => {
      root.render(<QuinnWidget context={dirty} />);
    });
    const packed = JSON.stringify(window.PrequireQuinn?.scanContext);
    expect(packed).not.toMatch(/visitor@|415|555|1212/);
    expect(window.PrequireQuinn?.scanContext?.url).toBe('https://example.com');
  });
});

describe('openQuinnWidget', () => {
  beforeEach(() => {
    const happy = (window as unknown as { happyDOM?: { settings: { handleDisabledFileLoadingAsSuccess: boolean } } }).happyDOM;
    if (happy) happy.settings.handleDisabledFileLoadingAsSuccess = true;
    document.body.innerHTML = '';
    releaseQuinnWidget();
  });

  afterEach(() => {
    releaseQuinnWidget();
    document.body.innerHTML = '';
  });

  it('clicks the closed bubble and does not add a second script or toggle it shut', () => {
    const clicks = { n: 0 };
    mountHost(clicks);
    openQuinnWidget();
    openQuinnWidget();
    expect(clicks.n).toBe(1);
    expect(scripts()).toHaveLength(1);
  });

  it('opens the bubble after the script loads when the host is not ready yet', () => {
    const clicks = { n: 0 };
    openQuinnWidget();
    expect(clicks.n).toBe(0);
    expect(scripts()).toHaveLength(1);
    mountHost(clicks);
    scripts()[0].dispatchEvent(new Event('load'));
    expect(clicks.n).toBe(1);
    expect(scripts()).toHaveLength(1);
  });
});

describe('mailto CTAs become Quinn triggers', () => {
  it('renders a button that opens Quinn and not a mailto link', () => {
    const html = renderToStaticMarkup(<FixGapsLink />);
    expect(html).not.toMatch(/mailto:/);
    expect(html).toContain('data-quinn-open');
    expect(html).toContain('Fix these gaps');
    expect(html).toContain('type="button"');
  });

  const pages = [
    'app/scan/page.tsx',
    'app/overview/page.tsx',
    'app/report/[scan_id]/page.tsx',
    'app/readiness/[check_id]/page.tsx',
  ];

  it('scan result pages mount the widget and have no mailto CTA', () => {
    for (const page of pages) {
      const src = read(page);
      expect(src, page).toContain('<QuinnWidget');
      expect(src, page).not.toMatch(/mailto:/);
      expect(src, page).not.toMatch(/fixHref/);
    }
  });

  it('the category prompt and the gap button both call openQuinnWidget', () => {
    expect(read('components/FixGapsLink.tsx')).toMatch(/onClick=\{\(\) => openQuinnWidget\(\)\}/);
    expect(read('components/ScanDisplay.tsx')).toMatch(/onClick=\{\(\) => openQuinnWidget\(\)\}/);
    expect(read('components/ScanDisplay.tsx')).not.toMatch(/href=\{fixHref\}/);
  });
});

// @vitest-environment happy-dom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Behaviour of the scan page when /api/scan does not return the scan stream.
// The edge firewall's per-IP limit answers with a plain 429; other failures
// (platform 5xx, a missing body) must not leave the page silent either.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams('url=https://example.com'),
}));
vi.mock('@/lib/track', () => ({ track: vi.fn() }));
vi.mock('@/lib/urlPrivacy', () => ({ stripEmailFromAddressBar: vi.fn() }));
vi.mock('@/components/QuinnWidget', () => ({ QuinnWidget: () => null }));

import ScanPage from './page';

const RATE_LIMITED = 'Too many scans from your connection. Please wait 10 minutes and try again.';
const NO_RESPONSE = 'No response from server. Please try again.';

let root: Root;
let container: HTMLDivElement;

async function renderWith(response: Response) {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal('fetch', fetchMock);
  await act(async () => {
    root.render(<ScanPage />);
  });
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
  return fetchMock;
}

function alertText() {
  return container.querySelector('[role="alert"]')?.textContent ?? null;
}

describe('scan page when the scan stream is not returned', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  });

  it('a 429 from the edge shows the wait message and re-enables the form', async () => {
    const fetchMock = await renderWith(new Response('Too Many Requests', { status: 429 }));
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(alertText()).toBe(RATE_LIMITED);
    const button = container.querySelector('button[type="submit"]') as HTMLButtonElement;
    const input = container.querySelector('input[aria-label="Website URL"]') as HTMLInputElement;
    expect(button.textContent).toBe('Scan Page');
    expect(button.disabled).toBe(false);
    expect(input.disabled).toBe(false);
  });

  it('a platform 5xx shows the generic message, not the rate-limit one', async () => {
    await renderWith(new Response('Bad Gateway', { status: 503 }));
    expect(alertText()).toBe(NO_RESPONSE);
  });

  it('an OK response with no body shows the generic message', async () => {
    await renderWith(new Response(null, { status: 200 }));
    expect(alertText()).toBe(NO_RESPONSE);
  });
});

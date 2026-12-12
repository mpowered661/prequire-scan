// Loads https://quinn-api.prequire.ai/widget.js once and keeps
// window.PrequireQuinn.scanContext in step with the scan result on screen.
// The widget reads that object when the visitor opens the chat (initSession).
// Leaving a result page clears the context and hides the bubble; the script tag
// stays so a later result page does not inject a second copy.

import { buildQuinnScanContext, type QuinnScanContext } from '@/lib/quinnScanContext';

export const QUINN_WIDGET_SRC = 'https://quinn-api.prequire.ai/widget.js';

const HOST_ID = 'quinn-widget-host';

declare global {
  interface Window {
    PrequireQuinn?: { scanContext?: QuinnScanContext };
  }
}

let active = false;

function viewOf(doc: Document): Window | null {
  return doc.defaultView;
}

function applyHostVisibility(doc: Document): void {
  const host = doc.getElementById(HOST_ID);
  if (!host) return;
  host.hidden = !active;
}

export function findQuinnWidgetScript(doc: Document = document): HTMLScriptElement | null {
  for (const node of doc.querySelectorAll('script')) {
    if (node.getAttribute('src') === QUINN_WIDGET_SRC) return node;
  }
  return null;
}

/** Insert the widget script if it is not already in the document. */
export function ensureQuinnWidgetScript(doc: Document = document): HTMLScriptElement {
  const existing = findQuinnWidgetScript(doc);
  if (existing) return existing;

  const script = doc.createElement('script');
  script.src = QUINN_WIDGET_SRC;
  script.async = true;
  script.setAttribute('data-prequire-widget', '');
  script.addEventListener('load', () => applyHostVisibility(doc));
  (doc.body ?? doc.documentElement).appendChild(script);
  return script;
}

/** Publish sanitized context and make sure the widget script is present a single time. */
export function syncQuinnWidget(context: unknown, doc: Document = document): void {
  const safe = buildQuinnScanContext(context);
  const view = viewOf(doc);
  if (!safe || !view) {
    releaseQuinnWidget(doc);
    return;
  }
  active = true;
  view.PrequireQuinn = { scanContext: safe };
  ensureQuinnWidgetScript(doc);
  applyHostVisibility(doc);
}

function clickBubbleIfClosed(doc: Document): boolean {
  const host = doc.getElementById(HOST_ID);
  const root = host?.shadowRoot;
  if (!host || !root) return false;
  const panel = root.getElementById('panel');
  const bubble = root.getElementById('bubble');
  if (!(bubble instanceof HTMLElement)) return false;
  host.hidden = false;
  // The bubble toggles. Click only while the panel is closed so a second
  // call (or a late load handler) does not immediately dismiss the chat.
  const closed = !panel || panel.classList.contains('hidden');
  if (closed) bubble.click();
  return true;
}

/**
 * Load the widget if needed and open the chat. Safe to call before the
 * script has finished: the bubble is clicked once #quinn-widget-host exists.
 */
export function openQuinnWidget(doc: Document = document): void {
  active = true;
  const script = ensureQuinnWidgetScript(doc);
  applyHostVisibility(doc);
  if (clickBubbleIfClosed(doc)) return;
  if (script.dataset.quinnOpenBound === '1') return;
  script.dataset.quinnOpenBound = '1';
  script.addEventListener('load', () => {
    applyHostVisibility(doc);
    clickBubbleIfClosed(doc);
  });
}

/** Drop scan context and hide the bubble. The script tag is left in place. */
export function releaseQuinnWidget(doc: Document = document): void {
  active = false;
  const view = viewOf(doc);
  if (view?.PrequireQuinn) {
    delete view.PrequireQuinn.scanContext;
    if (Object.keys(view.PrequireQuinn).length === 0) delete view.PrequireQuinn;
  }
  applyHostVisibility(doc);
}

'use client';

import { openQuinnWidget } from '@/lib/quinnWidget';

// "Fix these gaps" opens Quinn with the scan context already on the page.
// It is a button, not a mailto link: the visitor's email app is not involved.
export function FixGapsLink({
  label = 'Fix these gaps →',
  size = 'md',
}: {
  label?: string;
  size?: 'md' | 'lg';
}) {
  const pad = size === 'lg' ? 'px-8 py-3' : 'px-5 py-2.5 text-sm';
  return (
    <span className="inline-flex flex-col items-center gap-1">
      <button
        type="button"
        data-quinn-open=""
        onClick={() => openQuinnWidget()}
        className={`inline-block bg-orange-500 hover:bg-orange-400 text-slate-950 font-semibold rounded-xl transition-colors ${pad}`}
      >
        {label}
      </button>
      <span className="text-xs text-slate-400">Opens a chat with Quinn about this scan</span>
    </span>
  );
}

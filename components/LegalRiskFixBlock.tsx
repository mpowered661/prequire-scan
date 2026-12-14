'use client';

import { useState } from 'react';
import { applyLegalFixToQuinnContext } from '@/lib/legal-risk/quinn';
import type { LegalRiskFix, LegalRiskPlatform } from '@/lib/legal-risk/types';
import { openQuinnWidget } from '@/lib/quinnWidget';

const PLATFORMS: { id: LegalRiskPlatform; label: string }[] = [
  { id: 'wordpress', label: 'WordPress' },
  { id: 'wix', label: 'Wix' },
  { id: 'squarespace', label: 'Squarespace' },
  { id: 'html', label: 'HTML' },
];

function openFix(id: string, title: string) {
  const view = document.defaultView;
  const current = view?.PrequireQuinn?.scanContext ?? null;
  const next = applyLegalFixToQuinnContext(current, id, title);
  if (view && next) view.PrequireQuinn = { scanContext: next };
  openQuinnWidget();
}

export function LegalRiskFixBlock({
  signalId,
  why,
  fixes,
  platform,
}: {
  signalId: string;
  why?: string;
  fixes: LegalRiskFix[];
  platform: LegalRiskPlatform;
}) {
  const [selected, setSelected] = useState<LegalRiskPlatform>(platform);
  if (fixes.length === 0) return null;

  return (
    <div className="mt-3 rounded-xl border border-slate-800 bg-[#0a101c] p-3">
      <h3 className="text-sm font-semibold text-slate-100">How to fix this</h3>
      {why ? <p className="text-xs text-slate-400 mt-1 leading-relaxed">{why}</p> : null}
      <div className="flex flex-wrap gap-1 mt-3" role="group" aria-label="Platform">
        {PLATFORMS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-pressed={selected === item.id}
            onClick={() => setSelected(item.id)}
            className={`text-xs px-2 py-1 rounded-md border ${selected === item.id ? 'border-orange-400 text-orange-200' : 'border-slate-700 text-slate-400'}`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {fixes.map((fix) => (
        <div key={fix.id} id={`legal-fix-${signalId}-${fix.id}`} className="mt-3">
          <h4 className="text-sm text-slate-200">{fix.title}</h4>
          <ol className="mt-2 list-decimal pl-4 space-y-1">
            {fix.steps_by_platform[selected].map((step, index) => (
              <li key={index} className="text-xs text-slate-300 leading-relaxed">{step}</li>
            ))}
          </ol>
          {fix.snippet ? (
            <div className="mt-2">
              <pre className="text-xs text-slate-300 overflow-x-auto whitespace-pre-wrap"><code>{fix.snippet}</code></pre>
              <button
                type="button"
                onClick={() => { void navigator.clipboard?.writeText(fix.snippet ?? ''); }}
                className="mt-1 text-xs text-orange-300"
              >
                Copy
              </button>
            </div>
          ) : null}
          <p className="text-xs text-slate-400 mt-2 leading-relaxed">
            <span className="text-slate-200">Check your fix.</span> {fix.verify}
          </p>
          <button
            type="button"
            data-quinn-open=""
            data-legal-fix-id={fix.id}
            data-legal-fix-title={fix.title}
            onClick={() => openFix(fix.id, fix.title)}
            className="mt-2 text-xs font-semibold text-slate-950 bg-orange-500 hover:bg-orange-400 rounded-lg px-3 py-1.5"
          >
            Fix this for me
          </button>
        </div>
      ))}
    </div>
  );
}

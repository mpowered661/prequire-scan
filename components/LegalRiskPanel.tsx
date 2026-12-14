import { LegalRiskFixBlock } from '@/components/LegalRiskFixBlock';
import { parseLegalRisk } from '@/lib/legal-risk/guard';
import { priorityOf } from '@/lib/legal-risk/fix-library';
import { legalRiskSummaryText } from '@/lib/legal-risk/summary';
import type { LegalRiskPlatform, LegalRiskSignal, LegalRiskStatus } from '@/lib/legal-risk/types';

// Same honesty rule as Accessibility Signals: counts and a stated limit,
// never a 0–100 bar. Status is text as well as colour. Fix text is visible
// and is not a legal verdict.

const STATUS_STYLES: Record<LegalRiskStatus, { dot: string; text: string; label: string }> = {
  pass: { dot: 'bg-green-500', text: 'text-green-400', label: 'clear' },
  warn: { dot: 'bg-orange-400', text: 'text-orange-300', label: 'review' },
  not_assessable: { dot: 'bg-slate-600', text: 'text-slate-400', label: 'not assessed' },
};

function platformOf(value: unknown): LegalRiskPlatform {
  if (value === 'wordpress' || value === 'wix' || value === 'squarespace' || value === 'html') return value;
  return 'html';
}

function SignalBlock({ signal, platform }: { signal: LegalRiskSignal; platform: LegalRiskPlatform }) {
  const styles = STATUS_STYLES[signal.status] ?? STATUS_STYLES.not_assessable;
  const showFix = (signal.status === 'warn' || signal.status === 'not_assessable') && (signal.fixes?.length ?? 0) > 0;
  return (
    <div id={`legal-signal-${signal.id}`} data-legal-status={signal.status} className="py-3">
      <div className="flex items-start gap-3">
        <span className={`mt-1.5 w-2 h-2 rounded-full flex-shrink-0 ${styles.dot}`} />
        <div className="flex-1 min-w-0">
          <span className="text-sm text-slate-200">{signal.label}</span>
          <p className="text-xs text-slate-400 mt-0.5 leading-relaxed">{signal.detail}</p>
          {signal.page_url ? <p className="text-xs text-slate-500 mt-1 truncate">Page: {signal.page_url}</p> : null}
          {signal.evidence.length > 0 && (
            <ul className="mt-2 space-y-1">
              {signal.evidence.map((item, i) => (
                <li key={`${item.signal}-${i}`} className="text-xs text-slate-300">
                  <span className="text-slate-500 font-mono">{item.signal}</span>
                  {' · '}
                  “{item.snippet}”
                  {item.source ? <span className="text-slate-500"> · {item.source}</span> : null}
                  {item.page_url ? <span className="text-slate-500"> · {item.page_url}</span> : null}
                </li>
              ))}
            </ul>
          )}
          {showFix ? (
            <LegalRiskFixBlock
              signalId={signal.id}
              why={signal.why}
              fixes={signal.fixes ?? []}
              platform={platform}
            />
          ) : null}
        </div>
        <span className={`text-xs font-mono uppercase whitespace-nowrap ${styles.text}`}>{styles.label}</span>
      </div>
    </div>
  );
}

export function LegalRiskPanel({
  result,
  variant = 'full',
}: {
  result: unknown;
  variant?: 'full' | 'summary';
}) {
  const legal = parseLegalRisk(result);
  if (!legal) return null;

  if (variant === 'summary') {
    return (
      <div className="flex items-start gap-3">
        <span className="text-xs text-slate-400 w-32 shrink-0">Legal-risk signals (static HTML)</span>
        <span className="text-xs text-slate-300">
          {legalRiskSummaryText(legal.signals)}
          <span className="block text-slate-400 mt-0.5">{legal.disclaimer}</span>
        </span>
      </div>
    );
  }

  const platform = platformOf(legal.meta.platform);
  const fixItems = legal.signals.flatMap((signal) =>
    (signal.fixes ?? []).map((fix) => ({
      key: `${signal.id}-${fix.id}`,
      signalId: signal.id,
      id: fix.id,
      title: fix.title,
      priority: priorityOf(fix.id) ?? signal.priority ?? 9,
    })),
  ).sort((a, b) => a.priority - b.priority || a.title.localeCompare(b.title));

  return (
    <section className="mt-6 bg-[#0d1525] border border-slate-800 rounded-2xl p-6" aria-label="Website Legal-Risk Signals">
      <div className="flex items-center gap-2 mb-4">
        <span className="text-xl" aria-hidden="true">🔍</span>
        <h2 className="font-semibold text-slate-100 text-lg">Website Legal-Risk Signals (static HTML)</h2>
      </div>
      <div className="mb-5">
        <p className="text-sm font-semibold text-slate-200">{legalRiskSummaryText(legal.signals)}</p>
        <p className="text-xs text-slate-400 mt-1 leading-relaxed">{legal.disclaimer}</p>
      </div>
      {fixItems.length > 0 && (
        <nav aria-label="Fix list" className="mb-5">
          <h3 className="text-sm font-semibold text-slate-100 mb-2">Fix list</h3>
          <ol className="list-decimal pl-4 space-y-1">
            {fixItems.map((item) => (
              <li key={item.key} className="text-xs text-slate-300">
                <a href={`#legal-fix-${item.signalId}-${item.id}`} className="text-orange-300 hover:text-orange-200">
                  {item.title}
                </a>
              </li>
            ))}
          </ol>
        </nav>
      )}
      <div className="divide-y divide-slate-800/60">
        {legal.signals.map((signal) => (
          <SignalBlock key={signal.id} signal={signal} platform={platform} />
        ))}
      </div>
    </section>
  );
}

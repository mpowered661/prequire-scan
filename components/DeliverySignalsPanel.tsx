import type { DeliverySignals } from '@/lib/delivery-signals';

// Page delivery signals (scoring v2): facts from the page HTML and response headers,
// shown with counts and no score. Replaces the AI-estimated performance category.
function kb(bytes: number): string {
  return bytes < 1024 ? `${bytes} bytes` : `${(bytes / 1024).toFixed(1)} KB`;
}

function rows(s: DeliverySignals): [string, string][] {
  return [
    ['HTML size (uncompressed)', kb(s.html_bytes)],
    ['Compression', s.compression === 'none' ? 'None reported by the server' : s.compression],
    ['Cache-Control header', s.cache_control ?? 'Not set'],
    ['Render-blocking stylesheets in <head>', String(s.render_blocking_stylesheets)],
    ['Render-blocking scripts in <head>', String(s.render_blocking_scripts)],
    ['Images without width and height', s.images_total ? `${s.images_missing_dimensions} of ${s.images_total}` : 'No images'],
    ['Lazy-loaded images', s.images_total ? `${s.images_lazy} of ${s.images_total}` : 'No images'],
    ['Web font loading', s.font_display_swap === null ? 'No web fonts detected' : s.font_display_swap ? 'Uses font-display swap' : 'No font-display setting found'],
    ['Connection hints (preconnect, dns-prefetch)', String(s.connection_hints)],
  ];
}

export function DeliverySignalsPanel({ signals }: { signals: DeliverySignals }) {
  return (
    <section aria-labelledby="delivery-signals-heading" className="bg-[#0d1525] border border-slate-800 rounded-2xl p-6">
      <div className="flex items-center gap-2 mb-1">
        <span className="text-xl" aria-hidden="true">⚡</span>
        <h2 id="delivery-signals-heading" className="font-semibold text-slate-100 text-lg">Page delivery signals</h2>
      </div>
      <p className="text-xs text-slate-400 mb-4 leading-relaxed">
        Read from the page HTML and response headers of one fetch. Not a speed measurement, and not part of the score.
      </p>
      <dl className="divide-y divide-slate-800/60 mb-5">
        {rows(signals).map(([label, value]) => (
          <div key={label} className="flex items-start justify-between gap-4 py-2">
            <dt className="text-sm text-slate-200">{label}</dt>
            <dd className="text-sm text-slate-300 font-mono text-right break-all">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs font-mono text-slate-400 uppercase tracking-wider mb-2">Not assessed</p>
      <ul className="space-y-1">
        {signals.not_assessed.map((item) => (
          <li key={item} className="text-sm text-slate-400">{item}</li>
        ))}
      </ul>
    </section>
  );
}

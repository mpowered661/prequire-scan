'use client';

import { useState, useRef, useEffect, Suspense } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { PASSTHROUGH, stripEmailFromAddressBar } from '@/lib/urlPrivacy';

function EntryPageInner() {
  const router       = useRouter();
  const searchParams = useSearchParams();
  const [url, setUrl] = useState(searchParams.get('url') ?? '');
  const autoRanRef   = useRef(false);

  function overviewHref(rawUrl: string): string {
    const params = new URLSearchParams({ url: rawUrl.trim() });
    PASSTHROUGH.forEach((k) => {
      const v = searchParams.get(k);
      if (v) params.set(k, v);
    });
    return `/overview?${params.toString()}`;
  }

  useEffect(() => {
    stripEmailFromAddressBar();
    if (autoRanRef.current) return;
    const paramUrl = searchParams.get('url') ?? '';
    if (!paramUrl.trim()) return;
    autoRanRef.current = true;
    router.push(overviewHref(paramUrl));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    router.push(overviewHref(url));
  }

  return (
    <main id="main-content" className="min-h-screen bg-[#060d18] text-slate-100">
      {/* Hero */}
      <section className="max-w-3xl mx-auto px-4 pt-20 pb-12 text-center">
        <div className="inline-flex items-center gap-2 bg-orange-500/10 border border-orange-500/20 rounded-full px-4 py-1.5 mb-6">
          <span className="w-2 h-2 bg-orange-500 rounded-full animate-pulse" />
          <span className="text-xs font-mono text-orange-400 uppercase tracking-wider">
            Prequire Scan
          </span>
        </div>

        <h1 className="text-4xl sm:text-5xl font-bold mb-4 leading-tight">
          Can AI crawlers reach your site,
          <br />
          <span className="text-orange-400">and can they read it?</span>
        </h1>

        <p className="text-slate-400 text-lg mb-10">
          Two checks. One score. A simulated check of whether AI crawlers may fetch and read your pages,
          and an estimate of how clearly your content states its facts.
          {' '}It does not show whether any AI assistant cites or recommends you.
        </p>

        {/* Input */}
        <form onSubmit={handleSubmit} className="max-w-xl mx-auto text-left">
          <label htmlFor="site-url" className="block text-xs font-medium text-slate-300 mb-1.5">
            Website URL
          </label>
          <div className="flex gap-3">
            <input
              id="site-url"
              type="text"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://yoursite.com"
              className="flex-1 bg-[#0d1525] border border-slate-700 rounded-xl px-4 py-3 text-slate-100 placeholder-slate-500 focus:outline-none focus:border-orange-500 transition-colors font-mono text-sm"
            />
            <button
              type="submit"
              disabled={!url.trim()}
              className="bg-orange-500 hover:bg-orange-400 disabled:bg-orange-500/40 disabled:cursor-not-allowed text-slate-950 font-semibold px-6 py-3 rounded-xl transition-colors whitespace-nowrap"
            >
              Run Scan
            </button>
          </div>
        </form>

        {/* Check preview cards */}
        <div className="mt-12 grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-xl mx-auto text-left">
          <div className="bg-[#0d1525] border border-slate-800 rounded-xl p-4">
            <p className="text-xs font-mono text-orange-400 uppercase tracking-wider mb-1">
              Crawler Access Check
            </p>
            <p className="text-sm text-slate-300">
              Can AI crawlers fetch your pages? (simulated by user agent)
            </p>
          </div>
          <div className="bg-[#0d1525] border border-slate-800 rounded-xl p-4">
            <p className="text-xs font-mono text-orange-400 uppercase tracking-wider mb-1">
              Citation Readiness Check
            </p>
            <p className="text-sm text-slate-300">
              How clearly does your page state its facts? (an estimate; AI answers are not tested)
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}

export default function EntryPage() {
  return (
    <Suspense>
      <EntryPageInner />
    </Suspense>
  );
}

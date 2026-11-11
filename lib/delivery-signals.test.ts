import { describe, it, expect } from 'vitest';
import { buildDeliverySignals, NOT_ASSESSED_DELIVERY } from './delivery-signals';

const h = (o: Record<string, string> = {}) => new Headers(o);

const PAGE = `<!doctype html><html><head>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="dns-prefetch" href="//cdn.example.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter&display=swap">
<link rel="stylesheet" href="/print.css" media="print">
<link rel="stylesheet" href="/late.css" media="print" onload="this.media='all'">
<link rel="stylesheet" href="/main.css">
<script src="/blocking.js"></script>
<script src="/async.js" async></script>
<script defer src="/defer.js"></script>
<script type="module" src="/mod.js"></script>
<script>inline()</script>
<script type="application/ld+json">{"@type":"Organization"}</script>
</head><body>
<script src="/body.js"></script>
<img src="/a.png" width="10" height="10" alt="">
<img src="/b.png" width="10" alt="">
<img src="/c.png" loading="lazy" alt="x">
<IMG SRC="/d.png" HEIGHT=5 WIDTH=5 LOADING=LAZY alt="y">
</body></html>`;

describe('buildDeliverySignals', () => {
  const s = buildDeliverySignals(PAGE, h({ 'content-encoding': 'br', 'cache-control': 'public, max-age=600' }));

  it('counts only stylesheets that block rendering in <head>', () => {
    // main.css and the Google Fonts sheet; print and onload-swapped sheets do not block
    expect(s.render_blocking_stylesheets).toBe(2);
  });

  it('counts only external scripts in <head> without async, defer or type=module', () => {
    expect(s.render_blocking_scripts).toBe(1);
  });

  it('counts images, images without both width and height, and lazy images (case-insensitive)', () => {
    expect(s.images_total).toBe(4);
    expect(s.images_missing_dimensions).toBe(2);
    expect(s.images_lazy).toBe(2);
  });

  it('reads web fonts, font-display and connection hints from the HTML', () => {
    expect(s.web_fonts).toBe(true);
    expect(s.font_display_swap).toBe(true);
    expect(s.connection_hints).toBe(2);
  });

  it('reports compression and cache policy exactly as served', () => {
    expect(s.compression).toBe('br');
    expect(s.cache_control).toBe('public, max-age=600');
    expect(s.html_bytes).toBe(Buffer.byteLength(PAGE, 'utf8'));
  });

  it('says "none" and absent when the headers are missing, never a guess', () => {
    const bare = buildDeliverySignals('<html><head></head><body>x</body></html>', h());
    expect(bare.compression).toBe('none');
    expect(bare.cache_control).toBeNull();
    expect(bare.web_fonts).toBe(false);
    expect(bare.font_display_swap).toBeNull();
    expect(bare.images_total).toBe(0);
  });

  it('is not fooled by attribute names inside URLs', () => {
    const t = buildDeliverySignals('<head><script src="/defer-async-module.js"></script></head>', h());
    expect(t.render_blocking_scripts).toBe(1);
  });

  it('treats everything before <body> as the head when there is no <head> element', () => {
    const t = buildDeliverySignals('<link rel=stylesheet href=a.css><body><link rel=stylesheet href=b.css>', h());
    expect(t.render_blocking_stylesheets).toBe(1);
  });

  it('lists what it cannot assess, including real speed', () => {
    expect(s.not_assessed).toEqual(NOT_ASSESSED_DELIVERY);
    expect(NOT_ASSESSED_DELIVERY.join(' ')).toMatch(/Core Web Vitals/);
    expect(NOT_ASSESSED_DELIVERY.join(' ')).toMatch(/Server response time/);
  });

  it('carries no score', () => {
    expect(Object.keys(s)).not.toContain('score');
    expect(s.version).toMatch(/^2026-11/);
  });
});

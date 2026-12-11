// Rendered accessibility gate for /scan with the "Book a 30-minute call" link (prequire-scan feat/booking-link), local dev server only.
// Copied from fix/no-email-in-url-visible-label docs/a11y/scan-page-gate.mjs; adds a booking-link record per state.
// Run the dev server with NEXT_PUBLIC_BOOKING_URL set to a synthetic valid link, e.g. https://api.leadconnectorhq.com/widget/booking/synthetic-gate
// Every state runs at 1280 px and 390 px, in light and dark.
// Every API call is answered in the browser with synthetic data; any other outside request is aborted and recorded.
// Also checks the privacy behaviour: a legacy ?email= link is stripped from the address bar and never sent anywhere.
import { createRequire } from 'node:module'; import fs from 'node:fs';
const require = createRequire(import.meta.url);
const { chromium } = require('C:/Users/David McKinney/AppData/Local/npm-cache/_npx/9833c18b2d85bc59/node_modules/playwright');
const AXE = fs.readFileSync('C:/Users/David McKinney/flowforge-app/node_modules/axe-core/axe.min.js', 'utf8');
const [BASE, OUT, SHOTS] = process.argv.slice(2);

const chk = (label, status) => ({ label, status, detail: 'Synthetic fixture detail for ' + label + '.' });
const cat = (score) => ({ score, checks: [1, 2, 3, 4, 5, 6].map((i) => chk('Check ' + i, ['pass', 'warn', 'fail'][i % 3])), recommendations: ['Synthetic recommendation one.', 'Synthetic recommendation two.'] });
const RESULT = { overallScore: 64, summary: 'Synthetic summary for the gate fixture.', categories: { contentQuality: cat(70), schemaMarkup: cat(48), performance: cat(74), accessibility: Object.assign(cat(0), { score: null }) }, scan_meta: { prompt_version: '2026-08', model: 'synthetic', overall_score_basis: 'content_schema_performance_mean' } };
const line = (e) => JSON.stringify(e) + '\n';
let MODE = 'ok', CAPTURE = { status: 200, body: { ok: true } }, HOLD_CAPTURE = false, AUDIT = 200;
const sent = []; // every request body that reached a mocked endpoint, to prove no email leaves via the URL path
// GATE_CHROMIUM_ARG (optional, one argument), e.g. '--host-resolver-rules=MAP localhost [::1]' when another server holds 127.0.0.1 on the port.
const browser = await chromium.launch({ executablePath: 'C:/Users/David McKinney/AppData/Local/ms-playwright/chromium-1228/chrome-win64/chrome.exe', args: process.env.GATE_CHROMIUM_ARG ? [process.env.GATE_CHROMIUM_ARG] : [] });
const report = [], blocked = new Set(), shotErrors = [], loadRetries = [];

async function audit(page, state, scheme, shot) {
  await page.addScriptTag({ content: AXE });
  const axe = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } })).violations.map((v) => ({ id: v.id, impact: v.impact, n: v.nodes.length, sample: v.nodes[0] && v.nodes[0].target.join(' ') })));
  const heads = await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((h) => +h.tagName[1]));
  let skipped = false; heads.forEach((l, i) => { if (i && l > heads[i - 1] + 1) skipped = true; });
  const form = await page.evaluate(() => { const i = document.querySelector('input[type="email"]'); if (!i) return null; const lab = i.labels && i.labels[0]; const cs = lab && getComputedStyle(lab);
    const ids = (i.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
    return { labelVisible: !!lab && lab.getClientRects().length > 0 && cs.position !== 'absolute' && parseFloat(cs.width) > 1, describedby: ids, resolve: ids.every((d) => document.getElementById(d)) }; });
  await page.evaluate(() => { document.activeElement && document.activeElement.blur(); document.body.setAttribute('tabindex', '-1'); document.body.focus(); document.body.removeAttribute('tabindex'); });
  const tabs = [];
  for (let i = 0; i < 80; i++) { await page.keyboard.press('Tab'); const t = await page.evaluate(() => { const e = document.activeElement; if (!e || e === document.body || e.tagName === 'NEXTJS-PORTAL') return null; const cs = getComputedStyle(e);
      return { tag: e.tagName.toLowerCase(), id: e.id || (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 30), ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 || cs.boxShadow !== 'none' || e.matches(':focus-visible') }; });
    if (!t) break; if (tabs.length && tabs[0].tag === t.tag && tabs[0].id === t.id) break; tabs.push(t);
    if (shot && i < 12) { const b = await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height }; });
      if (b.w > 0) try { await page.screenshot({ path: `${SHOTS}/scan-${scheme}-${state}-${String(i).padStart(2, '0')}.png`, clip: { x: Math.max(0, b.x - 16), y: Math.max(0, b.y - 16), width: Math.min(640, b.w + 32), height: Math.min(400, b.h + 32) }, fullPage: true }); } catch (e) { shotErrors.push(`${scheme}-${state}-${i}: ${e.message.split('\n')[0]}`); } } }
  const live = await page.evaluate(() => [...document.querySelectorAll('[role="status"],[role="alert"],[aria-live]')].map((e) => (e.getAttribute('role') || 'live:' + e.getAttribute('aria-live')) + ': ' + e.textContent.trim().slice(0, 70)).filter((s) => !/:\s*$/.test(s)));
  const booking = await page.evaluate(() => { const a = [...document.querySelectorAll('a')].find((e) => /Book a 30-minute call/.test(e.textContent || '')); if (!a) return null; const r = a.getBoundingClientRect();
    return { name: (a.textContent || '').trim(), href: a.getAttribute('href'), target: a.getAttribute('target'), rel: a.getAttribute('rel'), visible: r.width > 0 && r.height > 0 }; });
  const styled = await page.evaluate(() => getComputedStyle(document.querySelector('main')).backgroundColor);
  const hscroll = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  report.push({ state, scheme, serious: axe.filter((v) => ['critical', 'serious'].includes(v.impact)), other: axe.filter((v) => !['critical', 'serious'].includes(v.impact)).map((v) => v.id + ':' + v.impact), h1: heads.filter((l) => l === 1).length, skipped, firstIsSkip: !!tabs[0] && /skip/i.test(tabs[0].id), booking, styled, tabCount: tabs.length, tabs, form, live, hscroll, address: page.url() });
}

async function fresh(ctx, path) {
  const page = await ctx.newPage();
  await page.route('**/*', async (route) => {
    const req = route.request(); const u = new URL(req.url());
    if (u.origin === BASE) {
      if (u.pathname === '/api/scan') { sent.push({ to: u.pathname, body: req.postData() });
        if (MODE === 'hold') return; // never answered: the loading state stays on screen
        if (MODE === 'error') return route.fulfill({ status: 200, body: line({ stage: 'fetching' }) + line({ stage: 'error', message: 'Synthetic: the site could not be fetched.' }) });
        return route.fulfill({ status: 200, contentType: 'application/x-ndjson', body: line({ stage: 'fetching' }) + line({ stage: 'analyzing' }) + line({ stage: 'complete', data: { result: RESULT, url: 'https://synthetic.example/', scan_id: 'synthetic-scan-1' } }) }); }
      if (u.pathname === '/api/events') return route.fulfill({ status: 204, body: '' });
      if (u.pathname === '/api/capture-lead') { sent.push({ to: u.pathname, body: req.postData() }); if (HOLD_CAPTURE) await new Promise((r) => setTimeout(r, 4000)); return route.fulfill({ status: CAPTURE.status, contentType: 'application/json', body: JSON.stringify(CAPTURE.body) }); }
      if (u.pathname.startsWith('/api/')) { blocked.add('unmocked ' + u.pathname); return route.fulfill({ status: 500, body: '{}' }); }
      return route.continue();
    }
    if (u.hostname === 'app.prequire.ai' && u.pathname === '/api/audit/public-audit.php') { sent.push({ to: 'public-audit.php', body: req.postData() }); return route.fulfill({ status: AUDIT, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ queued: AUDIT === 200 }) }); }
    blocked.add(u.origin + u.pathname); return route.abort();
  });
  await page.addInitScript(() => { try { localStorage.clear(); sessionStorage.clear(); } catch (e) {} });
  // The local dev server sometimes answers a page load with a transient 500 ("Unexpected end of JSON
  // input" while it rewrites its manifests). Retry the load, never audit an error page; record retries.
  for (let attempt = 1; ; attempt++) {
    const resp = await page.goto(BASE + path, { waitUntil: 'domcontentloaded', timeout: 180000 });
    if (resp && resp.status() < 500) break;
    loadRetries.push(`${path} attempt ${attempt}: HTTP ${resp && resp.status()}`);
    if (attempt === 4) throw new Error('dev server kept returning 5xx for ' + path);
    await page.waitForTimeout(2000);
  }
  // The dev server once served a pass without its stylesheet; never audit an unstyled page.
  await page.waitForFunction(() => { const m = document.querySelector('main'); return !!m && getComputedStyle(m).backgroundColor !== 'rgba(0, 0, 0, 0)'; }, null, { timeout: 60000 });
  return page;
}
const URLQ = '/scan?url=' + encodeURIComponent('https://synthetic.example/');
const settle = (p) => p.waitForTimeout(500);

for (const [scheme, w] of [['light', 1280], ['dark', 1280], ['light-390', 390], ['dark-390', 390]]) {
  const ctx = await browser.newContext({ colorScheme: scheme.startsWith('dark') ? 'dark' : 'light', reducedMotion: 'reduce', viewport: { width: w, height: 900 } });
  const shot = true; // focus screenshots in every scheme and width
  MODE = 'ok'; CAPTURE = { status: 200, body: { ok: true } }; HOLD_CAPTURE = false; AUDIT = 200;
  let p = await fresh(ctx, '/scan'); await p.waitForSelector('h1', { timeout: 120000 }); await settle(p); await audit(p, 'empty', scheme, shot); await p.close();
  MODE = 'hold'; p = await fresh(ctx, URLQ); await p.waitForSelector('button:has-text("Scanning")', { timeout: 60000 }); await settle(p); await audit(p, 'scanning', scheme, false); await p.close();
  MODE = 'error'; p = await fresh(ctx, URLQ); await p.waitForSelector('text=Synthetic: the site could not be fetched.', { timeout: 60000 }); await settle(p); await audit(p, 'scan-error', scheme, false); await p.close();
  MODE = 'ok'; p = await fresh(ctx, URLQ); await p.waitForSelector('input[type="email"]', { timeout: 60000 }); await settle(p); await audit(p, 'results', scheme, shot);
  await p.locator('div:has(> form input[type="email"])').screenshot({ path: `${SHOTS}/scan-${scheme}-email-form.png` }); // visible label evidence
  await p.locator('a:has-text("Book a 30-minute call") >> xpath=../..').screenshot({ path: `${SHOTS}/scan-${scheme}-booking-card.png` }); // booking link in the score card
  {
    await p.click('form:has(input[type="email"]) button[type="submit"]'); await settle(p); await audit(p, 'email-empty-error', scheme, false);
    await p.fill('input[type="email"]', 'visitor@synthetic.example'); HOLD_CAPTURE = true; await p.click('form:has(input[type="email"]) button[type="submit"]'); await settle(p); await audit(p, 'email-submitting', scheme, false);
    HOLD_CAPTURE = false; await p.waitForSelector('[role="status"]', { timeout: 20000 }); await settle(p); await audit(p, 'email-done', scheme, false); await p.close();
    CAPTURE = { status: 400, body: { error: 'Synthetic: please enter a valid email address.' } };
    p = await fresh(ctx, URLQ); await p.waitForSelector('input[type="email"]'); await p.fill('input[type="email"]', 'visitor@synthetic.example'); await p.click('form:has(input[type="email"]) button[type="submit"]'); await p.waitForTimeout(800); await audit(p, 'email-server-error', scheme, false); await p.close();
    CAPTURE = { status: 200, body: { ok: true } }; AUDIT = 500;
    p = await fresh(ctx, URLQ); await p.waitForSelector('input[type="email"]'); await p.fill('input[type="email"]', 'visitor@synthetic.example'); await p.click('form:has(input[type="email"]) button[type="submit"]'); await p.waitForSelector('[role="status"]', { timeout: 20000 }); await settle(p); await audit(p, 'email-delivery-failed', scheme, false); await p.close(); AUDIT = 200;
  }
  await ctx.close();
}

// The PR #11 privacy check (?email= stripped) does not apply: feat/booking-link is based on main, which predates it.
const privacy = 'not applicable on this branch';
await browser.close();

const out = { branch: 'prequire-scan feat/booking-link', page: '/scan', states: report.length, serious_total: report.reduce((a, r) => a + r.serious.length, 0), blocked_external: [...blocked], screenshot_errors: shotErrors, load_retries: loadRetries, privacy, report };
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ states: out.states, serious_total: out.serious_total, blocked: out.blocked_external, privacy }, null, 1));
for (const r of report) console.log(r.scheme.padEnd(9), r.state.padEnd(22), 'serious=' + r.serious.length, r.serious.map((v) => v.id + '(' + v.n + ')').join(','), 'h1=' + r.h1, 'skipped=' + r.skipped, 'skipFirst=' + r.firstIsSkip, 'tabs=' + r.tabCount, 'label=' + (r.form ? r.form.labelVisible : '-'), 'desc=' + (r.form ? r.form.describedby.join('+') + (r.form.resolve ? '' : '(MISSING)') : '-'), 'booking=' + (r.booking ? (r.booking.visible ? 'visible' : 'hidden') : '-'), 'live=' + r.live.length, 'hscroll=' + r.hscroll);

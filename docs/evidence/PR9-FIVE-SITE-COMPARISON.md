# PR #9: five-site before/after score comparison

PR #9 (`fix/cf-passive-script-not-challenge`) stops the readiness scanner from treating Cloudflare's passive JavaScript Detections script (`/cdn-cgi/challenge-platform/scripts/jsd/main.js`) as a browser challenge. This document records what the fix changes on five live public sites, using the scanner's own code at each commit.

Raw results: [PR9-FIVE-SITE-COMPARISON.json](PR9-FIVE-SITE-COMPARISON.json).

## Summary

- The PR's claim holds. prequire.ai scored **0** before the fix and **100** after it. discord.com went from **0** to **100** for the same reason.
- No genuine challenge was missed. All 66 captured bodies that carry a real challenge marker (the orchestrator path, `_cf_chl` or "just a moment") are still detected after the fix. This includes every crawler request to canva.com and crunchyroll.com, which were challenged in both runs.
- The fix changed no verdict that it should not have changed. The control site's score did change, from 100 to 50, but that came from live rate limiting during the second scan, not from the fix. Rerunning both commits' analyzers over the identical saved bodies gives identical results for every body that does not contain the passive script.
- Limitation: two of the four non-Prequire sites (canva.com and crunchyroll.com) serve the passive script only to a real browser. The scanner's Node requests, including its own browser-UA request, got a genuine challenge instead. So the fix's positive effect was observed live on two sites (prequire.ai and discord.com), not four.

## Method

- **Code path.** `buildReport(url, { include_seo_bots: false })` from `lib/aeo-readiness/report-builder.ts`. This is the call `app/api/aeo-readiness-check/route.ts` makes. It does all of the scanner's fetching: one request per fetched crawler UA, one browser-UA request, `robots.txt`, and a HEAD for `llms.txt`.
- **Commits.**
  - Before: `d32d3c3`, main.
  - After: `a405c53`, the PR #9 head.
  - The two differ only in `lib/aeo-readiness/content-analyzer.ts` and its test and fixture. `package.json` and the lockfile are identical.
- **Harness.** [`pr9-five-site/harness.ts`](pr9-five-site/harness.ts) is run through its own config ([`harness.vitest.config.ts`](pr9-five-site/harness.vitest.config.ts)), so the normal `vitest run` never collects it. It wraps `safeFetch` only to read a clone of each response body. It records status, size, SHA-256 and challenge markers. Requests, headers, redirects and robots handling are the scanner's own, unchanged.
- **One scan per site per commit.** Each site was scanned with the before commit and then immediately with the after commit, about 10 to 30 seconds apart. All scans ran on 2026-12-11, 02:47 to 02:49 UTC, from one residential host.
- **robots.txt.** It was handled exactly as the scanner handles it. The scanner fetches `robots.txt` once and records a per-crawler verdict. It requests only the homepage, which it does regardless of robots, because the request is the test. No other pages were requested.
- **Load.** There was no load testing. Each scan makes 15 requests. The site screening was one `curl` GET of each candidate homepage.
- **Offline cross-check.** Live responses vary between two scans, so every saved body was also run through each commit's `analyzeContentDelivery()`, with no network access. This is the only function the PR changes. The bodies were:
  - all 150 responses from the 10 scans;
  - the 13 screening homepages.

  On the same bytes, this isolates the code change from live variance.

### Site selection

The other four sites are public homepages of well-known organisations, fronted by Cloudflare (`cf-ray` header present). None is a prospect. They were screened with one browser-UA `curl` GET on 2026-12-11:

| Site | Status for browser-UA `curl` | Passive JSD script | Role |
|---|---|---|---|
| prequire.ai | 200 | yes | Required site |
| discord.com | 200 | yes | Passive script |
| www.canva.com | 200 | yes | Passive script |
| www.crunchyroll.com | 200 | yes | Passive script |
| www.digitalocean.com | 200 | no | Control: Cloudflare, no passive script |

## Results

| Site | Score before | Score after | Changed crawler verdicts | Why |
|---|---|---|---|---|
| prequire.ai | 0 | 100 | 10 of 12 fetched crawlers: undeterminable → accessible (GPTBot, ChatGPT-User, OAI-SearchBot, ClaudeBot, Claude-SearchBot, Claude-User, PerplexityBot, Perplexity-User, CCBot, Meta-ExternalAgent) | Each is a 200 response with the full page. Its only challenge "indicator" was `challenge-platform`, from the passive script path. |
| discord.com | 0 | 100 | 12 of 12 fetched crawlers: undeterminable → accessible | Same cause: 200 responses with the full page, matched only on the passive script path. |
| www.canva.com | 0 | 0 | none | Every scanner request, including its own browser-UA request, got a 403 Cloudflare challenge (`_cf_chl`, orchestrator path). It is still detected after the fix. Six crawlers are `blocked` by robots.txt in both runs. |
| www.crunchyroll.com | 0 | 0 | none | Every scanner request got a 403 "Just a moment" challenge. It is still detected after the fix. |
| www.digitalocean.com (control) | 100 | 50 | 8 accessible → partial; 4 accessible → undeterminable | **Not caused by the fix.** In the second scan, Cloudflare answered 5 of the 15 requests with 429 and a challenge page. Those were CCBot, Bytespider, Meta-ExternalAgent, Amazonbot and the browser-UA request. The challenged browser body made the other crawlers' content diverge by 94% ("partial"). No body from this site contained the passive script, and the offline cross-check gives identical results at both commits. The rate limiting was most likely set off by the three requests to this site in under two minutes: the screening GET and two 15-request scans. |

Robots-only tokens (Google-Extended, Applebot-Extended) are not fetched and did not change on any site.

### Verdicts that should not change

- **prequire.ai, Bytespider and Amazonbot.**
  - Both runs: HTTP 403. The body is a 1,839-byte "403 Forbidden" page that contains the passive script and no challenge marker.
  - Verdict: `undeterminable` in both runs, unchanged.
  - Only the reason changed. Before, it was "Browser challenge". After, it is "HTTP 403 refusal". The after reading is the accurate one: this page is a refusal, not a challenge.
- **Genuine challenges.** Every body with the orchestrator path, `_cf_chl` or "just a moment" was detected by both commits (66 of 66). Besides the scan bodies above, this includes nine screening homepages that served a real challenge to a browser UA: npmjs.com, stackoverflow.com, quora.com, udemy.com, namecheap.com, kickstarter.com, producthunt.com, glassdoor.com and upwork.com.
- **No observed body had both the passive script and a genuine challenge marker.** The live data does not exercise that combination. The PR's unit test covers it: the orchestrator path is still detected.

### Offline cross-check (same bytes, both commits)

| Body content | Bodies | Before | After |
|---|---|---|---|
| Passive script only | 55 | `js_challenge` | `ok` |
| Passive script only | 1 | `js_challenge` | `client_side_rendered` (crunchyroll.com's browser-served shell, which is small and script-heavy) |
| Genuine challenge marker | 66 | `js_challenge` | `js_challenge` |
| Neither | 31 | `ok` | `ok` |
| Empty (llms.txt HEAD, empty responses) | 10 | `empty` | `empty` |

Classification changed only on bodies whose single match was the passive script path. Nothing else changed.

## Reproduce

From a checkout of each commit, with `node_modules` installed:

```sh
PR9_SITE=https://discord.com/ PR9_LABEL=after PR9_OUT=/path/to/out \
  npx vitest run --config docs/evidence/pr9-five-site/harness.vitest.config.ts
```

For the before run, copy `docs/evidence/pr9-five-site/` into a `d32d3c3` checkout. Results vary with live site behaviour; wait between runs to avoid rate limits.

## Not covered

- No re-scan of the control site was run after its rate limit cleared, to keep to one scan per site per commit. The offline cross-check stands in as the clean control.
- The results were observed from one host at one time. Cloudflare behaviour differs by network and by each site's settings.

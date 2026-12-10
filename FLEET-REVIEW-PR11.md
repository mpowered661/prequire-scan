**Fleet advisory read-only review of `mpowered661/prequire-scan` PR #11 at head `4f59897` (`4f5989779755bbcef29a6d2ba90b885b67d646cf`).**
**This is not a signed acceptance, and must not be quoted as one. Nothing was executed, installed, or changed; every statement below is from reading the code at that head.**

# Fleet review: PR #11, scanner report-privacy release

All `file:line` references are to the tree at `4f59897` (read with `git show 4f59897:<path>`; the working tree is on `main`, so open the files from the branch, not from disk).

## Verdict

**ACCEPT WITH CONDITIONS** at head `4f5989779755bbcef29a6d2ba90b885b67d646cf`.

The diff does what its first claim says inside this repository: no page reads `email` from the URL any more, no URL this app builds contains an email, and the two automatic sends are gone. It is a strict privacy improvement over `main` and I found no path where merging it increases exposure. But the second half of the title, "send only after confirmation", is enforced only in the browser; the server still accepts and stores an email on `/api/scan`; the new tests do not cover the wiring they are named after; and one claim in the PR body is contradicted by the PR's own evidence file.

Conditions (each one is a thing to do and then check):

- **C1. Run the suite and attach the output.** No CI runs tests on this branch (no `.github/` at this head; the only PR checks are Vercel). Run `npm test` and `npx tsc --noEmit` on `4f59897` and paste the summary lines into the PR. Check: the PR shows the real pass count, not a typed number.
- **C2. Close the server side of `/api/scan`.** Ignore `email` for callers without the internal token, or remove it. Check: `app/api/scan/route.ts:255` no longer passes a client-supplied `email` for `source: 'public'`, and a test posts `{url, email}` and asserts `saveScanResult` got `email: null`.
- **C3. Decide the ship order with the landing PR and write it down.** If the scanner ships first while the landing still redirects with `&email=`, a visitor who was told the report would be emailed gets nothing and is not told why. Check: either the landing change is live first, or `/overview` shows a line telling homepage visitors to confirm their address.
- **C4. Correct the PR body.** "live regions on errors/confirmations" is false for the scan error state, and "focus visible on every stop (screenshots)" covers 4 of 26 states. Check: the body says what the evidence shows (Findings 5 and 6).
- **C5. Decide what a visitor sees when the capture is a duplicate or the queue fails.** Today both end with a message that says delivery will happen, with no code in this repo that makes it happen (Finding 3). Check: an owner decision recorded on the PR, or a fix.
- **C6. Remove `name` from `PASSTHROUGH` or use it.** It is personal data carried in the URL for no remaining purpose (Finding 4). Check: `lib/urlPrivacy.ts:6`.

## What I verified

### Premises in the brief

- Head of `fix/no-email-in-url` is `4f59897…` locally, on `origin`, and per `gh pr view 11` at the start and again at the end of the review. The branch did not move.
- 31 files, +1376/−116, draft, base `main`, merge-base `d32d3c3` (current `main`). All as briefed.
- PR #10 and PR #11 change disjoint files (#10: `.github/workflows/test.yml`, `components/EmailReportForm.a11y.test.ts`, `components/EmailReportForm.tsx`). PR #9 touches only `lib/aeo-readiness/*`. No textual conflict with either. One coupling: PR #11's tests read `components/EmailReportForm.tsx` as text (`lib/reportQueue.test.ts:85,96`), and #10 rewrites that file; #10's version still contains `role="status"`, so the pin survives. PR #10 also adds the only CI workflow, so #11's tests run in CI only after #10 lands.

### Q1. Does a visitor's email stop reaching any URL?

**For URLs this app builds: yes. For the inbound request that carries a legacy `?email=`: no, and it cannot from client code.**

`lib/urlPrivacy.ts` exports `PASSTHROUGH` (line 6, no `email`), `withoutEmail` (9–15) and `stripEmailFromAddressBar` (18–23). Every call site:

- `app/page.tsx:5` import; `:15` `PASSTHROUGH` builds the `/overview` href; `:23` strip, before the `router.push` at `:28`.
- `app/overview/page.tsx:20` import; `:73` `PASSTHROUGH` builds the `/api/scan` body; `:174` strip.
- `app/scan/page.tsx:13` import; `:182` strip.
- `lib/urlPrivacy.test.ts:4`. Nothing else imports it.

Independent sweep (`git grep` over `app`, `components`, `lib`, `next.config.ts` for `email`, `searchParams`, `location.`, `referrer`, `console.`, `fetch(`):

- No `get('email')` remains in any page. The only places an email is placed in a request are POST bodies: `components/EmailReportForm.tsx:90` and `:134`, and the now-uncalled `lib/reportQueue.ts:77`.
- No redirect with a `Location` header exists; there is no middleware and `next.config.ts` is empty.
- Analytics: `lib/track.ts:9–11` sends only `{event, props}`; `lib/events.ts:25` allowlists `surface, scan_id, band, reason, duplicate`. No URL, no email. No third-party script or pixel in `app/layout.tsx` (fonts are `next/font`, self-hosted).
- The only `mailto:` (`lib/fixLink.ts:31`) carries the owner's address and the scanned hostname, not the visitor's address.
- Server logs: `captureLead.ts:127–137` and `scanLeads.ts:46–55` log codes only.

Surviving paths, each reported:

1. **The first request.** `stripEmailFromAddressBar` runs in `useEffect` after hydration. The document GET for `/…?email=…` has already reached the host and its access log, and same-origin subresource requests made before the effect carry the full URL in `Referer` (default policy; no `Referrer-Policy` is set, `next.config.ts:3–5`). The strip cleans the address bar, copy/paste and later referrers. It does not clean logs. Only the landing-side change stops this at the source.
2. **`/api/scan` still accepts and stores `email`** from the JSON body: `app/api/scan/route.ts:41` and `:255`. Not a URL, but an unconsented email store the PR body implies is closed.
3. **`scanResults.ts:29` logs `error?.message`.** The repo's own comment at `scanLeads.ts:25–26` says Postgres messages echo row values. With path 2 open, a failed insert can write a supplied email to function logs. Low confidence that it fires in practice.
4. **Exact-name match only.** `?Email=`, `?EMAIL=` or `?e=` are left in the address bar (`urlPrivacy.ts:11`). Nothing reads them, so they are not sent anywhere by the app.
5. **`/report/[scan_id]` and `/readiness/[check_id]` do not strip.** Nothing reads the parameter there either.
6. **`name` still travels in the URL** (`urlPrivacy.ts:6`). Not an email, but personal data, and now unused.
7. **`utm_*` and `url` are forwarded and stored verbatim.** If a campaign tool merges an address into `utm_content`, it lands in `scan_leads`. Low confidence, pre-existing.

### Q2. Is "send only after confirmation" enforced on the server?

**No. It is enforced only by which code the browser runs.**

The send is a browser `fetch` to another host: `components/EmailReportForm.tsx:129`, `https://app.prequire.ai/api/audit/public-audit.php`, body `{url, email, name:'', scan_id}`. No handler in this repository sends mail, so no line in this repository can stop a send. That endpoint's code is not in this repo; whether it authenticates, rate-limits, or checks for a consent record is not checkable here. From what this repo sends it, it receives no proof of consent: no token, no reference to the `scan_leads` row.

Storing a lead by direct POST: `POST /api/capture-lead` with `{email, url, score}` reaches `captureLead` (`app/api/capture-lead/route.ts:49`) and inserts (`lib/supabase/captureLead.ts:114`). The checks are email shape (`route.ts:22`), URL present (`:26`), numeric score (`:42`). There is no origin check, no rate limit, no bot check, and `scan_id` is not verified to exist (`:52` accepts any string up to 300 characters). **Nothing stops it.**

"Confirmation" here means typing an address and pressing the button. It is not a double opt-in; anyone can enter someone else's address.

### Q3. Does consent gate the CRM write?

**Partly. The marketing flag is derived server-side and is safe. The lead write itself is gated by nothing but a well-formed POST.**

- Where a lead is stored: `captureLead.ts:114` (`scan_leads` insert), called from `capture-lead/route.ts:49`.
- There is no consent field the server requires. The act of POSTing is treated as consent.
- A missing or unknown `consent_source` is coerced to `scan_email_report_v1` (`captureLead.ts:24`), whose recorded scope is `report_and_occasional_emails` (`:18`). So the least-evidenced request is labelled with the broader scope. `route.test.ts:118–119` pins this as intended behaviour.
- Marketing opt-in is server-side and strict: `marketing_opt_in` is true only when the source is v2 and the value is exactly `true` (`captureLead.ts:75`, `route.ts:65`). A client cannot choose the scope string.
- The box: there is one checkbox, for marketing updates. It starts unticked (`EmailReportForm.tsx:55`, `:212`). There is no checkbox for the report itself; consent to the report is by submitting (`:227–230`).
- The CRM forward (GHL) happens downstream of `public-audit.php` per the comment at `EmailReportForm.tsx:122–125`. That request carries no consent scope and no marketing flag (`:132–137`), so this repo cannot gate what the CRM does with the contact. Not checkable beyond that.
- `homepage_audit_form_v1` is still accepted (`captureLead.ts:24`) although the homepage path is removed.

### Q4. Do the new tests bite?

Not executed (see Limitations). Read statically:

| Test | Fails when | Does not fail when |
|---|---|---|
| `urlPrivacy.test.ts:10–25`, five `withoutEmail` cases | the helper stops removing `email`, drops other params, or matches by prefix | the pages stop calling the helper |
| `:29` `PASSTHROUGH` has no `email` | `'email'` is added to that array | another list or a spread forwards it |
| `:36–42` three page pins | a page contains the literal `get('email')` or `const PASSTHROUGH =` | a page uses `searchParams.toString()`, `Object.fromEntries(searchParams)`, `getAll('email')`, a constant key, or a list with another name |
| `:43–46` no send without the form | `/overview` names `requestHomepageReport`, or `/scan` contains the text `public-audit.php` | `/scan` imports `queueEmailReport` or `PUBLIC_AUDIT_URL` from `lib/reportQueue` (no literal), or `/overview` calls the queue directly; the two pages are checked for different strings |
| `reportQueue.test.ts:87` form shown to everyone | a condition is put back between `cit.status === 'done' &&` and `<EmailReportForm` | the form is hidden another way |
| `:91` no automatic request | the three old identifier names reappear | the same behaviour returns under new names |
| `:95` status region | `role="status"` is removed from `EmailReportForm.tsx` | anything in this PR changes; that file is not in the diff and the test passes on `main` |

Stated plainly:

- **No test asserts that any page calls `stripEmailFromAddressBar`.** Delete the three `useEffect` lines and every test still passes. The function itself is untested (vitest runs in `node`, `vitest.config.ts:6`; no `window`).
- **`reportQueue.test.ts:40–77` (five tests) exercise `requestHomepageReport`, which has zero callers at this head.** They pass forever and protect no production path.
- **There is no server test for this change.** Nothing asserts `/api/scan` ignores an email or that a send needs a consent record.
- Every page-level test is a regex over source text. None renders a page.
- The Playwright gate that does drive a browser is not in the suite and cannot be re-run as committed: `docs/a11y/scan-page-gate.mjs:6,7,16` hard-code Windows paths on another machine.

### Q5. Does a consenting visitor still get their report?

**Yes on the main path, by reading.** `/?url=` → `app/page.tsx:28` → `/overview` → `runCitation` (`overview/page.tsx:104`) → `/api/scan` returns `complete` with `scan_id` (`scan/route.ts:285–291`) → form renders (`overview/page.tsx:529`; `/scan`: `scan/page.tsx:284`) → submit → `/api/capture-lead` 200 → POST to `public-audit.php` (`EmailReportForm.tsx:129`) → confirmation (`:168`). This is the same path non-homepage visitors used on `main`.

Where it breaks or degrades:

- **Duplicate within 24 hours** (`captureLead.ts:109`): the form skips the queue (`EmailReportForm.tsx:127`) and says "it's on its way" (`:160`). True only if the first request was queued.
- **Queue failure**: the form says "we'll retry delivery" (`:163–165`) and hides itself for the session (`:149`, `:61`). No retry exists in this repo, and a manual retry hits the duplicate branch. The removed homepage path queued on duplicates deliberately so a failed send was retryable (`reportQueue.ts:85`, `reportQueue.test.ts:65`). That recovery is lost.
- **429 from the queue** is now reported as a "snag" with a retry promise; the removed code had a distinct daily-limit message.
- **`scan_id` null** (persist failure, `scan/route.ts:259–261`): the form still queues with `scan_id: null`; per `reportQueue.ts:1–3` the cron then re-scans with a second engine and the emailed score can differ. The removed path refused to send in that case.
- **`name` is sent as `''`** (`EmailReportForm.tsx:135`).
- **Homepage visitors get no cue** that they must enter the address again.

### Q6. PR body versus diff

| # | Claim | Result |
|---|---|---|
| 1 | Email no longer read from the URL on `/`, `/overview`, `/scan` | Verified |
| 2 | Legacy `?email=` stripped with `replaceState`; utm and name kept | Verified in code; runtime evidence exists for `/scan` only (`SCAN-PAGE-A11Y-GATE.json:8–10`) |
| 3 | `/overview` no longer auto-requests the homepage report | Verified |
| 4 | `/scan` no longer sends email to `/api/scan` or queues `public-audit.php` | Verified for the client; the server still accepts it (`scan/route.ts:41,255`) |
| 5 | Report sent only after confirmation via `EmailReportForm`, source `scan_email_report_v2` | Verified for the UI (`EmailReportForm.tsx:91`); not enforced server-side (Q2) |
| 6 | No new send path | Verified; the diff adds no `fetch` |
| 7 | `requestHomepageReport` unused, left in place | Verified; only its definition and tests reference it |
| 8 | vitest 537/537, `tsc` clean | Not checkable. Vercel's build check passes, which is weak support for the type check only |
| 9 | 6 new tests fail against `main` | Consistent with reading `main` (three page pins, the no-send pin, two `/overview` pins). Not executed. The branch adds or rewrites 13 tests |
| 10 | 26 states, axe 0 critical/serious | Verified against the committed JSON (`:4–5`), which is a recorded artifact |
| 11 | Focus visible on every stop (screenshots) | **Overstated.** 22 screenshots: light scheme, `empty` and `results` only. The JSON flag accepts `e.matches(':focus-visible')` (`scan-page-gate.mjs:30`), true after any Tab |
| 12 | Live regions on errors/confirmations | **Refuted for the scan error.** The `scan-error` state records `"live": []` (`SCAN-PAGE-A11Y-GATE.json:67` onward); the element is `{error && <p className="mt-4 text-red-400 text-sm">{error}</p>}` (`scan/page.tsx:243`), no `role` |
| 13 | 390 px clean | Verified against the JSON |
| 14 | Privacy run: only request is `/api/scan` without the email | Verified against the JSON (`:7–16`), for `/scan` only; it inspects POST bodies, not URLs or `Referer` |
| 15 | Screen-reader script exists, not yet run; label is `sr-only` | Verified (`SCAN-PAGE-SCREEN-READER-ACCEPTANCE.md:33`; `EmailReportForm.tsx:184`) |
| 16 | Pairs with the landing branch; either can ship first | Not checkable (other repository). I doubt "either": see C3 |
| 17 | Rollback: promote `d32d3c3` | `d32d3c3` is `main`. That it is the Production deployment is not checkable |

### Q7. Scope

Inside: `app/page.tsx`, `app/overview/page.tsx`, `app/scan/page.tsx`, `lib/urlPrivacy.ts`, `lib/urlPrivacy.test.ts`, `lib/reportQueue.test.ts`.

Outside "no email in the URL, send after confirmation": **25 of the 31 files**, all under `docs/a11y/` (the gate JSON, the gate script, the screen-reader script, 22 screenshots; commits `be21e75` and `4f59897`, labelled T20 item 5). Only the privacy block of the gate is on topic. Also unannounced in the body: `name` no longer reaches the report, and the 429 and no-scan messages are gone.

## Findings

1. **High. "Send only after confirmation" has no server enforcement.** `components/EmailReportForm.tsx:129`; `app/api/capture-lead/route.ts:22–66`. A direct POST stores a lead; the send endpoint is called by the browser with no consent proof. Confirm: read the two files; no token links the capture to the send. Predates this PR, but the title claims it.
2. **Medium. `/api/scan` still stores a client-supplied email with no consent and no validation.** `app/api/scan/route.ts:41`, `:255`; the comment at `:247–250` describes a flow this PR removed. Confirm: no type or shape check on `email` before `saveScanResult`.
3. **Medium. False delivery messages on the only remaining path.** `EmailReportForm.tsx:127`, `:149`, `:160`, `:163–165`; `captureLead.ts:109`. Anyone who POSTs `{email, url, score}` first makes the real visitor's request a duplicate: no queue, "on its way" shown. Confirm: trace `duplicate === true` through `handleSubmit`.
4. **Medium. `name` is personal data in the URL with no consumer.** `lib/urlPrivacy.ts:6`; forwarded at `app/page.tsx:15` and `app/overview/page.tsx:73,111`; `/api/scan` does not read it; the form sends `name: ''` (`EmailReportForm.tsx:135`). Confirm: `git grep -n "name" 4f59897 -- app/api`.
5. **Medium. PR body claim refuted by its own evidence: the scan error is not announced.** `app/scan/page.tsx:243`; `docs/a11y/SCAN-PAGE-A11Y-GATE.json:67` onward; `SCAN-PAGE-SCREEN-READER-ACCEPTANCE.md:10` repeats the claim and step 5 (`:24`) will fail. Confirm: search the JSON for `"state": "scan-error"` and read its `live` array.
6. **Low. Focus evidence is thinner than stated.** `docs/a11y/scan-page-gate.mjs:30`, `:32–33`, `:65`. Confirm: count the PNGs (22) and their names.
7. **Medium. The wiring is untested and five tests cover dead code.** `lib/urlPrivacy.test.ts:34–46`; `lib/reportQueue.test.ts:40–77`. Confirm: see the Q4 table.
8. **Medium. No CI on this branch.** No `.github/` at `4f59897`; `gh pr checks 11` lists Vercel only.
9. **Low. The strip cannot remove the email from the first request's logs or same-origin `Referer`.** `lib/urlPrivacy.ts:18–23`; `next.config.ts:3–5`. A limit of the approach, not a bug.
10. **Low. Unknown consent source defaults to the broader scope.** `lib/supabase/captureLead.ts:18`, `:24`.
11. **Low. The gate script commits a personal name in local paths and is not re-runnable.** `docs/a11y/scan-page-gate.mjs:6,7,16`.
12. **Low, low confidence. `scanResults.ts:29` may log row values, including an email, on insert failure.**
13. **Low. Case variants of the parameter are not stripped.** `lib/urlPrivacy.ts:11`.
14. **Low. Stale allowlist value and dead export.** `captureLead.ts:24` (`homepage_audit_form_v1`); `lib/reportQueue.ts:57`. The body discloses the second.

## Limitations

- **No test was run.** There is no `node_modules` and the brief forbids installing. "537/537", "tsc clean" and "6 fail against main" are unverified by execution. Q4 is a static reading.
- **No Next.js documentation was read.** `AGENTS.md` says this Next version (16.2.4) differs from training data and points at `node_modules/next/dist/docs/`, which is absent. My statement that `history.replaceState` with the existing state is safe under this router is from general knowledge, not from this version's docs.
- **No live surface.** I made no request to any host. Whether production strips the parameter, what the host logs, and whether CORS on `public-audit.php` accepts the scanner origin are unobserved.
- **`public-audit.php`, the cron, GHL and Resend are outside this repository.** Whether the send endpoint checks consent, rate-limits or deduplicates is unknown. Q2 and Q3 stop at this repo's boundary.
- **The landing repository was not read**, by instruction. Whether it still emits `&email=`, and which scanner path it redirects to, is unknown. The gate's privacy run covers `/scan`; the code suggests homepage traffic lands on `/` then `/overview`, which the gate did not exercise.
- **No production data or database.** RLS state, migration 005, and whether `scan_results.email` holds rows from the old flow are unchecked.
- **The a11y JSON and screenshots are committed artifacts.** I read the JSON; I did not open the PNGs and cannot re-run the gate.
- **Browser-history behaviour after `replaceState`** (whether the original URL remains in the global history list) was not verified.
- **Same-provider review.** The PR was generated with Claude Code and this review is by a Claude model. Shared blind spots are possible; a human or different-provider read of Findings 1–3 is worth having.
- **PR comments** were not read; the query for them failed and I did not retry.

## Noticed, not done

- The URL input on `/scan` and `/` has no label (`app/scan/page.tsx:226`, `app/page.tsx:63`), yet the gate reports zero axe violations; worth a human check at step 3 of the script.
- `app/api/capture-lead/route.ts` has no abuse control of any kind; a remote branch `security/turnstile-clients` exists and was not reviewed.

# /scan: human screen-reader acceptance script

This script is for a person to run. The automated gate below is evidence, not acceptance. No human screen-reader pass has been done yet: Claude cannot run NVDA, JAWS or VoiceOver, and does not claim to have. Each row below must be run and recorded by a human tester before release.

## What the automated gate showed

Gate rerun on branch `fix/no-email-in-url-visible-label`, 2026-12-11, after the URL-label, scan-status and share-link fixes. Full output is in `SCAN-PAGE-A11Y-GATE.json`; the script is `scan-page-gate.mjs`. It ran against a local dev server (`next dev --webpack`), with synthetic API responses and no outside requests. The dev server's own log showed no `/api/` request during the run (the gate now checks this; a positive-control probe confirmed the log records such requests).

- **States covered: 54.** Each of these nine states was run in light, dark and forced colours, at both 1280 px and 390 px, all with `prefers-reduced-motion: reduce`:
  - empty
  - scanning
  - scan error
  - results
  - email: empty error
  - email: submitting
  - email: done
  - email: server error
  - email: delivery failed
- **axe-core** (WCAG 2.0, 2.1 and 2.2, levels A and AA): 0 critical or serious violations, and 0 of any other impact, in light and dark. Under forced colours axe's `color-contrast` rule is reported separately, not counted: axe pairs the author's text colour with the forced background (for example `#f1f5f9` on `#ffffff`), while Chromium actually paints system colours (black or dark blue text on white, recorded per state in the JSON). Every other axe rule: 0 violations under forced colours too.
- **Headings and layout.** Every state has exactly one `h1` and no skipped heading levels. Nothing scrolls horizontally at 390 px.
- **Keyboard.** The skip link is the first stop in every state. Every Tab stop shows a focus indicator. Under forced colours every stop draws an outline (the URL and email fields now keep a 2px outline there; before, their only focus cue was a border colour that forced colours repaint). The screenshots are in `scan-gate-shots/`, for every scheme and width.
- **Results tab order:**
  1. skip link
  2. URL field
  3. Scan Page
  4. Share this report (opens in a new tab)
  5. Fix these gaps
  6. email field
  7. Email my report
  8. updates checkbox
  9. Ask Prequire to fix these gaps
- **URL field label.** "Page URL to scan" is visible above the URL field and is its label in all 54 states. After a failed scan the field is also described by the error text (`aria-describedby="scan-url-error"`). See `scan-gate-shots/scan-*-results-01.png`.
- **Email field label.** "Email address for your report" is now visible in every state that shows the form. See `scan-gate-shots/scan-*-email-form.png`.
- **Live regions.** The gate logs every text change in a status or alert region, in order.
  - Scan start, polite `role="status"`: "Scan started. Results will be announced when ready." The stage messages (fetching, analysing, scoring) are shown on screen only and are not announced.
  - Scan done, the same status region: "Scan complete. Score 64 out of 100. Results are below." (64 is the synthetic score). Focus then moves to the results heading (the score label, an `h2`), which the page already scrolled to.
  - Scan error, `role="alert"`: the server's message. The status region is cleared, so the error is not paired with a stale "Scan started".
  - Email errors use `role="alert"`; email confirmations use `role="status"`.
- **Privacy.** A legacy `?email=` link is removed from the address bar and never sent anywhere.

## Known gaps: do not mark these as passes

These came from the gate and a read of the source. Testers should confirm what is actually announced. Each one needs a decision from the owner.

Former gaps 1 to 4 (URL field label, scan start and results not announced, new-tab link) are fixed on this branch; their rows below now state the expected announcement. Gaps 5 and 6 remain.

5. **On an email error, the consent text is no longer read.** The field is then described by the error alone. PR #10 fixes this (it adds the consent text to the description). Until #10 is merged, the expected announcement in row E2 omits the consent text.
6. **The email field is not marked required.** It has no `required` attribute, so no screen reader will say "required". Do not fail row E1 for that.

## Setup

Run each combination below and record the versions you used.

| Screen reader | Platform | Browser |
|---|---|---|
| NVDA (current) | Windows | Chrome, and Firefox |
| JAWS (current) | Windows | Chrome |
| VoiceOver | macOS | Safari |
| VoiceOver | iOS | Safari, on a phone (about 390 px wide) |

Use a preview deploy, or a local server, of this branch. To reach the scan error state, scan an address that cannot be fetched, such as `https://nonexistent.invalid/`.

Throughout the tables, these are the usual navigation keys and gestures:

- **Next heading:** NVDA and JAWS `H`; VoiceOver rotor set to Headings; iOS swipe down with the rotor on Headings.
- **Next form field:** NVDA and JAWS `F`; VoiceOver rotor set to Form Controls.
- **Move between items:** desktop Tab; iOS swipe right; double-tap to activate.

The expected announcements give the words that must be heard. The exact order and role words differ between screen readers, as shown.

## States and expected announcements

### P. Page load: empty state

| # | Action | Expected (all) | NVDA / JAWS | VoiceOver macOS / iOS | Pass/fail, what was heard |
|---|---|---|---|---|---|
| P1 | Open `/scan` | Page title "Free AEO Score — Prequire" | Title read on load | Title read on load; iOS reads it on first focus | |
| P2 | List headings | One level-1 heading: "Is your page ready for AI answer engines?" | `Insert+F7` (NVDA) or `Insert+F6` (JAWS) lists headings | Rotor, Headings | |
| P3 | Press Tab once (iOS: first swipe) | "Skip to main content, link" | "link, Skip to main content" | "Skip to main content, link" | |
| P4 | Activate the skip link | Focus moves to the main content | Next item read is in main | Same | |
| P5 | Move to the URL field | "Page URL to scan", edit. The label is also **visible** above the field. The placeholder may be read as a hint | "Page URL to scan, edit" (NVDA may add "https://yoursite.com/page") | "Page URL to scan, edit text" (iOS: "text field") | |
| P6 | Move on | "Scan Page, button, unavailable" (dimmed) while the field is empty | "button, unavailable" | "dimmed, button" | |

### S. Scanning, and scan error

| # | Action | Expected (all) | NVDA / JAWS | VoiceOver macOS / iOS | Pass/fail, what was heard |
|---|---|---|---|---|---|
| S1 | Type a real site and press Enter (iOS: double-tap Scan Page) | The button becomes "Scanning…" and is unavailable. Focus is not thrown to the top of the page | | | |
| S2 | Wait without moving | "Scan started. Results will be announced when ready." is read once, politely. The stage names (Fetching page, Analyzing content, …) are **not** read as they change | Read after the current speech ends | Read as a status; on iOS possibly after the current item | |
| S3 | Scan an unreachable site | The error is announced automatically, without moving focus (the exact text comes from the server). "Scan complete" is not announced | NVDA and JAWS read the alert immediately | VoiceOver reads the alert; on iOS it may come after the current item | |
| S4 | Move to the error text | The error is readable in place, as plain text | | | |
| S5 | After S3, move back to the URL field | "Page URL to scan, edit", then the error text as its description | NVDA reads the description; JAWS may need `Insert+Tab` | Description after a pause | |

### R. Results

| # | Action | Expected (all) | NVDA / JAWS | VoiceOver macOS / iOS | Pass/fail, what was heard |
|---|---|---|---|---|---|
| R1 | Let a scan finish | "Scan complete. Score N out of 100. Results are below." is announced, and focus moves to the results heading, which is read: "Strong AEO readiness", "Moderate — gaps to address" or "Significant AEO gaps", heading level 2. The two may overlap or one may cut the other short; record which you hear. The next Tab goes to "Share this report" | Heading read with "heading, level 2" | "heading" after the label | |
| R2 | List headings | 1. h1. 2. An h2 score label: "Strong AEO readiness", "Moderate — gaps to address" or "Significant AEO gaps". 3. The h3 "Want this report in your inbox?". 4. An h2 for each category. 5. The h3 "Want help fixing these gaps?". No skipped levels | | | |
| R3 | Read a category | Its heading, score and each check's pass/warn/fail are spoken as words. None of them depends on colour | | | |
| R4 | Tab to "Share this report (opens in a new tab)" | "Share this report (opens in a new tab), link". The arrow is not read. The words are also visible | "link, Share this report (opens in a new tab)" | "Share this report (opens in a new tab), link" | |
| R5 | Tab to "Fix these gaps →" | "Fix these gaps, link". Its hint ("Opens your email app…") is visible next to it | | | |

### E. Email report form

| # | Action | Expected (all) | NVDA / JAWS | VoiceOver macOS / iOS | Pass/fail, what was heard |
|---|---|---|---|---|---|
| E1 | Move to the email field | "Email address for your report", edit, then the consent text: "By submitting, you agree to receive this report by email…". The label is also **visible** above the field | "Email address for your report, edit, … By submitting, …" (JAWS may need `Insert+Tab` for the description) | "Email address for your report, edit text … By submitting, …" (the description may come after a pause) | |
| E2 | Leave the field empty and activate "Email my report" | "Please enter your email address." is announced once, without moving focus. The field is now invalid and described by the error. **Known gap 5:** the consent text is not read with it until #10 merges | Alert read; back on the field: "invalid entry" or "invalid" | Alert read; back on the field: "invalid data" | |
| E3 | Enter an address and submit | "Email my report" changes to "Sending…" and the field is unavailable | | | |
| E4 | Wait | Read once: "Report requested — check your inbox shortly…" | Read as a status, without moving focus | Read as a status; on iOS possibly after the current item | |
| E5 | Server rejects the address (test only: needs a server that returns 400) | The server's message is announced as an alert | | | |
| E6 | Delivery queue fails (test only) | "Your request is saved, but queuing the email hit a snag…" is read as a status | | | |
| E7 | Move to the updates checkbox | "Also send me occasional Prequire updates (optional). Unsubscribe anytime., checkbox, not checked". It is separate from the report consent | "checkbox, not checked, Also send me…" | "Also send me…, unticked, tick box" (iOS: "checkbox") | |
| E8 | Toggle the checkbox | The new state ("checked" or "ticked") is announced | | | |

Rows E5 and E6 need a server fault that cannot easily be produced on a live preview. The automated gate covers them with synthetic responses. A human tester may mark them "not run".

### X. Cross-cutting

| # | Check | Expected | Pass/fail |
|---|---|---|---|
| X1 | Privacy: open `/scan?url=https://example.com&email=someone@example.com` | The address bar no longer shows `email=`, and nothing is sent until you submit the form | |
| X2 | iOS at phone width: rows P1 to E4 | Same announcements; all controls reachable by swiping; nothing cut off | |
| X3 | Windows High Contrast (forced colours) on, then run P3, P5, E1 and E7 | The focus indicator (an outline on the URL and email fields), the field borders, both visible labels and the checkbox state all stay visible | |
| X4 | Browser zoom at 200% (desktop) | No content lost; the label stays above the field | |

## Sign-off

| Field | Entry |
|---|---|
| Tester | |
| Date | |
| NVDA and browser versions | |
| JAWS and browser versions | |
| macOS and VoiceOver versions | |
| iOS version and device | |
| Rows failed, and the known gaps confirmed | |

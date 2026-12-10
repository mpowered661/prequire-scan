# /scan: human screen-reader acceptance script

Automated gate (see `SCAN-PAGE-A11Y-GATE.json`, run 2026-12-09 on `fix/no-email-in-url`, local dev server, synthetic API responses, no outside requests):

- 26 states: empty, scanning, scan error and results, each in light and dark at 1280 px and 390 px; plus five email-form states (empty error, submitting, done, server error, delivery failed) in light and dark.
- axe-core (WCAG 2.0, 2.1 and 2.2 A/AA): 0 critical or serious violations, 0 others.
- One `h1` in every state, no skipped heading levels, no horizontal scroll at 390 px.
- Skip link first in every state. Tab order in results: skip link, URL field, Scan Page, Share this report, Fix these gaps, email field, Email my report, updates checkbox, Ask Prequire to fix these gaps.
- Focus indicator present on every stop; checked visually in `scan-gate-shots/`.
- Live regions: errors use `role="alert"`, confirmations use `role="status"`.

The automated gate is not acceptance. A person must run the steps below with NVDA + Chrome/Firefox on Windows, and VoiceOver + Safari on iOS or macOS, before release.

## Known item for the reviewer to judge

The email field's label ("Email address for your report") is visually hidden (`sr-only`). Screen readers announce it; sighted users see the placeholder `you@company.com` and the surrounding heading. axe passes it. PR #10 (`fix/scan-ci-and-email-label`, open) already makes this label visible and adds the consent text to the error description; it does not touch the files this branch changes. Run step 7 after both are merged.

## Steps (record pass/fail and what was announced)

1. Open `/scan`. The page title and the `h1` are announced. Heading navigation (NVDA `H`, VoiceOver rotor) lists one level-1 heading.
2. Press Tab once. "Skip to main content" is announced; Enter moves to the main content.
3. Tab to the URL field. Its name is announced. Type a site and press Enter.
4. While scanning, the progress text is announced, or at least the result is announced when it arrives. Focus is not lost to the top of the page.
5. Force an error (an unreachable site). The error message is announced without moving focus by hand.
6. On results: navigate by heading through the score and categories. Each category heading and score is announced; pass/warn/fail is spoken as text, not conveyed by colour alone.
7. Tab to the email field. Announced as "Email address for your report, edit, required" (or equivalent), plus the consent text it is described by.
8. Activate "Email my report" with the field empty. "Please enter your email address." is announced, and the field is described by the error.
9. Enter an address and submit. The confirmation ("Report requested…") is announced once.
10. The updates checkbox is announced as an unchecked, optional checkbox with its full label, separate from the report consent.
11. Privacy: open `/scan?url=https://example.com&email=someone@example.com`. The address bar no longer shows `email=`, and nothing is sent until you submit the form yourself.
12. Repeat 1–10 at a 390 px width (phone), and with Windows High Contrast / forced colours on: focus and checkbox state stay visible.

Reviewer, date, assistive technology and browser versions:

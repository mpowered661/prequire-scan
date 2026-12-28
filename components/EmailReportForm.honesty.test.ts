import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// A5 finding 2 (Dec 23): never tell a visitor a report was sent when it was not.
const src = readFileSync(path.join(process.cwd(), 'components/EmailReportForm.tsx'), 'utf8');
const queue = src.slice(src.indexOf('// 2. Queue the report email'), src.indexOf("if (state.phase === 'done')"));

describe('EmailReportForm report-request honesty', () => {
  it('always asks the queue, even when the capture row was a duplicate', () => {
    expect(queue).not.toMatch(/if \(!duplicate\)/);
    expect(src).not.toMatch(/duplicate = \(json as \{ duplicate\?: boolean \}\)\.duplicate === true;/);
  });
  it('shows "already requested" only when the queue answers 409 with duplicate:true', () => {
    expect(queue).toMatch(/if \(res\.status === 409\) \{[\s\S]{0,200}duplicate = body\.duplicate === true;[\s\S]{0,60}deliveryFailed = !duplicate;/);
  });
  it('never promises a retry that does not exist, and says the report was not sent', () => {
    expect(src).not.toMatch(/retry delivery/);
    expect(src).toMatch(/so it has not been sent/);
  });
  it('a failed request can be retried: the form is not hidden, and a native Try again button returns focus to the email field', () => {
    expect(src).toMatch(/if \(!deliveryFailed\) markSubmitted\(url\);/);
    expect(src).toMatch(/<button\s+type="button"[\s\S]{0,900}Try again/);
    expect(src).toMatch(/getElementById\('report-email'\)\?\.focus\(\)/);
  });
});

it('the queue request carries the consent record public-audit.php requires for an opt-in (F19)', () => {
  const call = src.slice(src.indexOf("fetch('https://app.prequire.ai/api/audit/public-audit.php'"));
  expect(call.slice(0, 900)).toMatch(/consent_source: 'scan_email_report_v2'/);
});

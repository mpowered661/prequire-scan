// Scan context handed to the Quinn widget as window.PrequireQuinn.scanContext.
// Quinn's sanitizeScanContext (prequire-quinn) keeps only url, an optional 0–100
// score, and up to 5 findings. grade and domain travel as extra metadata for when
// Quinn stores them. The grade is also the first finding so the current sanitizer
// still shows it to Quinn. Nothing here may carry visitor PII: the scanned URL is
// reduced to its origin, and email-like text or PII fields are dropped.

import type { ScanResult } from '@/lib/scanPrompt';
import { accessibilitySummary, CATEGORIES, scoreLabel } from '@/lib/scanUtils';

export const QUINN_SCAN_CONTEXT_LIMITS = {
  urlMax: 2048,
  findingsMax: 5,
  titleMax: 160,
  fixMax: 400,
  gradeMax: 160,
  domainMax: 253,
  /** Raw input cap. The emitted url is only the origin, so a long path does not count. */
  inputMax: 16384,
} as const;

export interface QuinnFinding {
  title: string;
  fix?: string;
}

export interface QuinnScanContext {
  url: string;
  domain: string;
  score?: number;
  grade?: string;
  findings: QuinnFinding[];
}

const GRADE_FINDING_PREFIX = 'Grade: ';

const EMAIL_RE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const PHONE_RE = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{3}\)[\s.-]?|\d{3}[\s.-])\d{3}[\s.-]\d{4}|\+\d{10,15}|\b\d{10,15}\b/g;

function scrubPii(value: string): string {
  return value.replace(EMAIL_RE, ' ').replace(IPV4_RE, ' ').replace(PHONE_RE, ' ');
}

/** Control characters and angle brackets out; emails, phones, and IPs out. */
export function cleanQuinnText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const s = scrubPii(
    value
      .replace(/[\t\n\r\f\v]/g, ' ')
      .replace(/[\u0000-\u0008\u000e-\u001f\u007f]/g, '')
      .replace(/[<>]/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
  return s || undefined;
}

function isBareEmail(value: string): boolean {
  return /^[^\s/]+@[^\s/]+$/.test(value);
}

/**
 * http(s) origin only: no userinfo, path, query, or fragment.
 * A bare hostname gets https. A bare email is rejected so it cannot become a host.
 */
export function sanitizeScannedUrl(value: unknown): { url: string; domain: string } | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > QUINN_SCAN_CONTEXT_LIMITS.inputMax) return undefined;
  if (isBareEmail(trimmed)) return undefined;

  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return undefined;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;

  const domain = parsed.hostname.replace(/\.$/, '').toLowerCase();
  if (!domain || domain.length > QUINN_SCAN_CONTEXT_LIMITS.domainMax || domain.includes('@')) return undefined;

  const host = domain.includes(':') ? `[${domain}]` : domain;
  const url = `${parsed.protocol}//${host}${parsed.port ? `:${parsed.port}` : ''}`;
  if (url.length > QUINN_SCAN_CONTEXT_LIMITS.urlMax || url.includes('@')) return undefined;
  return { url, domain };
}

function cleanScore(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const score = Math.round(value);
  if (score < 0 || score > 100) return undefined;
  return score;
}

interface RankedIssue {
  title: string;
  fix?: string;
  /** Lower is more severe. Missing scores sort after numbered ones, in input order. */
  severity: number;
  order: number;
}

function readIssues(value: unknown): RankedIssue[] {
  if (!Array.isArray(value)) return [];
  const issues: RankedIssue[] = [];
  value.forEach((item, order) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return;
    const raw = item as Record<string, unknown>;
    const title = cleanQuinnText(raw.title ?? raw.label, QUINN_SCAN_CONTEXT_LIMITS.titleMax);
    if (!title || title.startsWith(GRADE_FINDING_PREFIX)) return;
    const recommendationText = Array.isArray(raw.recommendations)
      ? raw.recommendations.filter((r): r is string => typeof r === 'string').join(' ')
      : undefined;
    const fix = cleanQuinnText(raw.fix ?? recommendationText, QUINN_SCAN_CONTEXT_LIMITS.fixMax);
    const scored = typeof raw.score === 'number' && Number.isFinite(raw.score) ? raw.score : undefined;
    // A perfect category is not an issue. Unscored rows were passed as issues already.
    if (scored !== undefined && scored >= 100) return;
    issues.push({
      title,
      ...(fix ? { fix } : {}),
      severity: scored === undefined ? 99 : scored,
      order,
    });
  });
  issues.sort((a, b) => a.severity - b.severity || a.order - b.order);
  return issues;
}

function toFinding(issue: RankedIssue): QuinnFinding {
  return issue.fix ? { title: issue.title, fix: issue.fix } : { title: issue.title };
}

/**
 * Build the object assigned to window.PrequireQuinn.scanContext.
 * Returns null when there is no usable scanned origin — Quinn drops that input.
 * PII-shaped fields on the input (email, name, phone, ip, tokens) are never read.
 */
export function buildQuinnScanContext(input: unknown): QuinnScanContext | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;

  const scanned = sanitizeScannedUrl(raw.url) ?? sanitizeScannedUrl(raw.domain);
  if (!scanned) return null;

  const grade = cleanQuinnText(raw.grade, QUINN_SCAN_CONTEXT_LIMITS.gradeMax);
  const issues = readIssues(raw.categories ?? raw.findings);
  const findings: QuinnFinding[] = [];
  if (grade) {
    const title = cleanQuinnText(`${GRADE_FINDING_PREFIX}${grade}`, QUINN_SCAN_CONTEXT_LIMITS.titleMax);
    if (title) findings.push({ title });
  }
  for (const issue of issues) {
    if (findings.length >= QUINN_SCAN_CONTEXT_LIMITS.findingsMax) break;
    findings.push(toFinding(issue));
  }

  const score = cleanScore(raw.score);
  return {
    url: scanned.url,
    domain: scanned.domain,
    ...(score !== undefined ? { score } : {}),
    ...(grade ? { grade } : {}),
    findings,
  };
}

function categoryFix(recommendations: string[] | undefined): string {
  return (recommendations ?? []).filter((r) => typeof r === 'string').join(' ');
}

/**
 * Citation scan → Quinn context. Grade defaults to the same label the scan and
 * report pages show. legal_risk is not read: its evidence can quote addresses,
 * phones, and emails from the scanned page, and Quinn's context stays free of that.
 */
export function quinnContextFromScan(url: string, result: ScanResult, grade?: string): QuinnScanContext | null {
  const categories = CATEGORIES.flatMap(({ key, label }) => {
    const cat = result.categories?.[key];
    if (!cat) return [];
    if (key === 'accessibility') {
      const summary = accessibilitySummary(cat.checks ?? []);
      if (summary.failed === 0 && summary.warned === 0) return [];
      const severity = Math.max(0, 100 - summary.failed * 20 - summary.warned * 10);
      if (severity >= 100) return [];
      return [{ title: label, score: severity, fix: categoryFix(cat.recommendations) }];
    }
    if (typeof cat.score !== 'number' || !Number.isFinite(cat.score)) return [];
    const rounded = Math.round(cat.score);
    if (rounded >= 100 || rounded < 0) return [];
    return [{ title: `${label} (${rounded}/100)`, score: rounded, fix: categoryFix(cat.recommendations) }];
  });

  const score = typeof result.overallScore === 'number' ? result.overallScore : undefined;
  return buildQuinnScanContext({
    url,
    score,
    grade: grade ?? (score !== undefined ? scoreLabel(score) : undefined),
    categories,
  });
}

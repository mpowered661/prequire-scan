import type { ExtractionResilienceResult } from '@/lib/extraction-resilience/types';
import type { DeliverySignals } from '@/lib/delivery-signals';

// Bump when the system prompt or check set changes — stored results stamp this
// so any score can say what produced it.
export const SCAN_PROMPT_VERSION = '2026-08';

// Scoring v2 (2026-11): the headline is the Content and Structured Data Readiness
// Score, the mean of content and schema. Performance is no longer an AI-inferred
// score; page delivery signals are reported instead. Stored results are never
// recomputed: rows without scoring_version render under the earlier model.
export const SCORING_VERSION = '2026-11-v2';
export const OVERALL_SCORE_BASIS = 'content_schema_mean';
export const LEGACY_OVERALL_SCORE_BASIS = 'content_schema_performance_mean';

export interface CheckItem {
  label: string;
  // 'not_assessable': the property cannot be verified from fetched HTML alone
  // (e.g. color contrast — all CSS is stripped before analysis; keyboard/focus
  // behavior — runtime properties). Reported, never scored.
  status: 'pass' | 'warn' | 'fail' | 'not_assessable';
  detail: string;
}

export interface CategoryResult {
  score: number; // 0–100
  checks: CheckItem[]; // exactly 6
  recommendations: string[]; // 2–3 items
}

// Accessibility is reported as signals only and never scored (2026-11-11): its checks are
// AI-judged from static HTML, so no 0-100 number is computed or stored.
export interface AccessibilityCategory extends Omit<CategoryResult, 'score'> {
  score: null;
}

export interface ScanMeta {
  prompt_version: string;
  model: string;
  // How overallScore was computed. v2 rows: mean of contentQuality and schemaMarkup.
  // Legacy rows: mean of contentQuality, schemaMarkup and the AI-inferred performance
  // score. Accessibility signals were excluded under both.
  overall_score_basis: typeof OVERALL_SCORE_BASIS | typeof LEGACY_OVERALL_SCORE_BASIS;
  scoring_version?: typeof SCORING_VERSION; // absent on rows scored before v2
}

export interface ScanResult {
  overallScore: number; // 0–100
  categories: {
    contentQuality: CategoryResult;
    schemaMarkup: CategoryResult;
    // Legacy rows only: the AI-estimated performance category. v2 rows omit it and
    // carry delivery_signals instead.
    performance?: CategoryResult;
    accessibility: AccessibilityCategory;
  };
  delivery_signals?: DeliverySignals;
  summary: string; // 1-sentence overall
  // Optional: results stored before 2026-08 predate version stamping.
  scan_meta?: ScanMeta;
  // Extraction Resilience — an independent, fully deterministic result that
  // asks whether important meaning survives machine extraction. Deliberately a
  // sibling of `categories`, not a member: computeOverallScore() reads only
  // contentQuality and schemaMarkup, so this cannot move the headline score.
  // Optional because it is computed non-fatally and because rows stored before
  // it existed do not carry it.
  extraction_resilience?: ExtractionResilienceResult;
}

// Server-side headline score (v2): mean of content and schema. Performance is not
// assessable from HTML and accessibility is judged from static HTML only, so
// neither moves the headline number.
export function computeOverallScore(categories: Pick<ScanResult['categories'], 'contentQuality' | 'schemaMarkup'>): number {
  return Math.round((categories.contentQuality.score + categories.schemaMarkup.score) / 2);
}

export const SCAN_SYSTEM_PROMPT = `You are an AEO (Answer Engine Optimization) expert analyst. When given a URL and its HTML content, you analyze the page for AI answer engine readiness and return a structured JSON audit.

GROUNDING RULES — follow these without exception:
- Base every finding and recommendation ONLY on content present in the provided HTML.
- Do not invent, assume, or infer titles, book names, product names, facts, or any details that do not appear in the HTML.
- If information relevant to a check is absent from the HTML, report it as absent — do not guess or fill gaps from outside knowledge.
- Citations, examples, and recommendations must reference only what is explicitly in the page content.

You evaluate 4 categories:
1. Content Quality — direct answers, structured prose, topic authority, citability, freshness signals, query alignment
2. Schema Markup — JSON-LD presence, FAQPage, Article, BreadcrumbList, HowTo, Entity markup, structured data validity
3. Performance — page weight signals, render-blocking resources, image optimization hints, Core Web Vitals indicators
4. Accessibility Signals (static HTML) — evaluate exactly these 4 checks from the HTML, in this order:
   1. Heading Hierarchy: single H1 present, no skipped levels (H1>H2>H3), logical semantic flow
   2. Alt Text: all images have descriptive alt text or explicit alt="" if decorative; no missing alt attributes
   3. ARIA Landmarks: explicit nav, main, header, footer landmarks present; no roleless div used where semantic HTML applies
   4. Semantic HTML and Form Labels: native button and anchor elements used for interactive controls; form inputs have associated labels; no div or span used as interactive element
   Then append exactly these 2 fixed items — always with status "not_assessable" and exactly this detail text: "Not assessable from fetched HTML — requires a rendered-page audit."
   5. Color Contrast
   6. Keyboard Navigation and Focus Management
   NEVER assign pass, warn, or fail to checks 5 and 6. Color contrast and keyboard/focus behavior cannot be verified from the HTML you receive (stylesheets and scripts are not included), so any verdict on them would be a guess.

For categories 1-3 produce exactly 6 checks (pass/warn/fail) and 2–3 actionable recommendations ordered by impact.

ACCESSIBILITY SCORING RUBRIC — apply this deterministic formula for the accessibility category only:
- Only the 4 evaluated checks are scored; each is worth 24 points (4 checks = 96 points base, round final score to nearest whole number)
- PASS: full 24 points
- WARN: 12 points
- FAIL: 0 points
- not_assessable checks contribute nothing to the score in either direction
- Apply a 4-point bonus if all 4 evaluated checks pass (making 100 achievable)
- Never return a score outside 0-100
- Always return exactly 6 checks (4 evaluated + 2 not_assessable) with exactly 2 recommendations ordered by impact; recommendations must address only the 4 evaluated checks

Return ONLY valid JSON matching this exact shape, no markdown fences:
{
  "overallScore": <0-100>,
  "summary": "<one sentence overall assessment>",
  "categories": {
    "contentQuality": {
      "score": <0-100>,
      "checks": [
        {"label": "<check name>", "status": "pass|warn|fail|not_assessable", "detail": "<brief explanation>"},
        ... (6 total)
      ],
      "recommendations": ["<rec 1>", "<rec 2>", "<optional rec 3>"]
    },
    "schemaMarkup": { ... same shape ... },
    "performance": { ... same shape ... },
    "accessibility": { ... same shape ... }
  }
}`;

export interface ExtractedSchema {
  blocksText: string;   // raw JSON text of all ld+json blocks, ready for the prompt
  types: string[];      // deduplicated list of all @type values found across all nodes
  hasSchema: boolean;
  hasMalformed: boolean;
  // Parsed root value of each successfully parsed block. Added for Extraction
  // Resilience, which needs to read declared values and organization names out
  // of structured data rather than re-parsing it with a second parser.
  // Purely additive — existing callers are unaffected.
  nodes: unknown[];
  blockCount: number;   // successfully parsed blocks
}

export const JSON_LD_LIMIT = 20000;

export function extractJsonLd(rawHtml: string): ExtractedSchema {
  // Match <script type="application/ld+json"> regardless of attribute order or extra
  // attributes (e.g. class="yoast-schema-graph"). The type attribute may appear anywhere.
  const blockRegex = /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const blocks: string[] = [];
  const types = new Set<string>();
  const nodes: unknown[] = [];
  let hasMalformed = false;
  let match: RegExpExecArray | null;

  while ((match = blockRegex.exec(rawHtml)) !== null) {
    const raw = match[1].trim();
    if (!raw) continue;

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      hasMalformed = true;
      blocks.push('[MALFORMED JSON-LD block — parse failed]');
      continue;
    }

    blocks.push(raw);
    nodes.push(parsed);

    // Collect @type values — handle both a root object and a @graph array
    const collectTypes = (node: unknown) => {
      if (!node || typeof node !== 'object') return;
      const obj = node as Record<string, unknown>;
      if (obj['@graph'] && Array.isArray(obj['@graph'])) {
        for (const child of obj['@graph']) collectTypes(child);
      }
      const t = obj['@type'];
      if (typeof t === 'string') types.add(t);
      if (Array.isArray(t)) t.forEach((v) => { if (typeof v === 'string') types.add(v); });
    };
    collectTypes(parsed);
  }

  const hasSchema = blocks.length > 0;
  // Bounded like the HTML body: the model sees at most JSON_LD_LIMIT characters of
  // schema text. @type values above are still collected from every block.
  const joined = blocks.join('\n\n');
  const blocksText = !hasSchema
    ? 'None detected.'
    : joined.length > JSON_LD_LIMIT
      ? joined.slice(0, JSON_LD_LIMIT) + '\n[...structured data truncated...]'
      : joined;

  return {
    blocksText,
    types: [...types],
    hasSchema,
    hasMalformed,
    nodes,
    blockCount: nodes.length,
  };
}

function preprocessHtml(html: string): string {
  // Strip noise tags wholesale — these consume token budget without adding AEO signal.
  // JSON-LD is extracted separately from raw HTML before this runs; stripping it here
  // is intentional so the body-content section stays clean for prose/heading/image scoring.
  let cleaned = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');

  // Collapse runs of whitespace so the budget reflects content density
  cleaned = cleaned.replace(/\s{2,}/g, ' ').trim();

  return cleaned;
}

export function buildUserPrompt(url: string, html: string): string {
  const today = new Date().toISOString().split('T')[0];

  // Schema extracted from RAW HTML — before any stripping touches the document
  const schema = extractJsonLd(html);

  // Body content cleaned for prose/heading/image scoring only
  const cleaned = preprocessHtml(html);
  const LIMIT = 40000;
  const body =
    cleaned.length > LIMIT ? cleaned.slice(0, LIMIT) + '\n[...truncated...]' : cleaned;

  return `Today's date is ${today}. Do not flag dates on or before today as future-dated errors.

URL: ${url}

STRUCTURED DATA — extracted from raw HTML before noise removal (use this section for all schema checks):
${schema.blocksText}

HTML BODY CONTENT — scripts/styles stripped (use this section for prose, headings, images, and accessibility checks):
${body}

Analyze this page for AEO readiness and return the JSON audit.`;
}

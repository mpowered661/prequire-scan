// Website Legal-Risk Signals — static HTML only.
//
// These are technical and policy signals. They are not a compliance score and
// not a legal determination. Nothing in this shape is allowed to carry a
// numeric score: the guard rejects any stored blob that has one.
//
// priority, why, fixes, and page_url are optional. Rows stored before they
// existed still parse and render.

export type LegalRiskStatus = 'pass' | 'warn' | 'not_assessable';

export type LegalRiskPlatform = 'wordpress' | 'wix' | 'squarespace' | 'html';

export interface LegalRiskEvidence {
  /** Stable id for the matched pattern, vendor, channel, or policy kind. */
  signal: string;
  /** Short quote or label taken from the fetched page. */
  snippet: string;
  /** href, script src, or form action when the page has one. */
  source: string | null;
  /** Page the quote was taken from, when more than the submitted URL was read. */
  page_url?: string;
}

export interface LegalRiskFix {
  id: string;
  title: string;
  steps_by_platform: Record<LegalRiskPlatform, string[]>;
  snippet?: string;
  verify: string;
}

export interface LegalRiskSignal {
  id:
    | 'policy_links'
    | 'trackers_and_consent'
    | 'form_consent'
    | 'business_contact'
    | 'testimonials_and_superlatives'
    | 'accessibility_overlay'
    | 'builder_shortcodes';
  label: string;
  status: LegalRiskStatus;
  detail: string;
  evidence: LegalRiskEvidence[];
  /** 1 = fix first. Omitted on clear signals and on rows stored before remediation text. */
  priority?: number;
  /** Plain-language reason. Not a legal verdict. */
  why?: string;
  fixes?: LegalRiskFix[];
  /** Page this signal's finding came from. */
  page_url?: string;
}

export interface LegalRiskResult {
  disclaimer: string;
  signals: LegalRiskSignal[];
  meta: {
    engine_version: string;
    method: 'static_html_pattern_match';
    /** Guessed from markup so the fix steps can open on a likely platform. */
    platform?: LegalRiskPlatform;
  };
}

// Website Legal-Risk Signals — static HTML only.
//
// These are technical and policy signals. They are not a compliance score and
// not a legal determination. Nothing in this shape is allowed to carry a
// numeric score: the guard rejects any stored blob that has one.

export type LegalRiskStatus = 'pass' | 'warn' | 'not_assessable';

export interface LegalRiskEvidence {
  /** Stable id for the matched pattern, vendor, channel, or policy kind. */
  signal: string;
  /** Short quote or label taken from the fetched page. */
  snippet: string;
  /** href, script src, or form action when the page has one. */
  source: string | null;
}

export interface LegalRiskSignal {
  id:
    | 'policy_links'
    | 'trackers_and_consent'
    | 'form_consent'
    | 'business_contact'
    | 'testimonials_and_superlatives';
  label: string;
  status: LegalRiskStatus;
  detail: string;
  evidence: LegalRiskEvidence[];
}

export interface LegalRiskResult {
  disclaimer: string;
  signals: LegalRiskSignal[];
  meta: {
    engine_version: string;
    method: 'static_html_pattern_match';
  };
}

export {
  analyzeLegalRisk,
  LEGAL_RISK_DISCLAIMER,
  LEGAL_RISK_VERSION,
  PRE_CONSENT_BLOCKING_LIMIT,
  policyHrefsFromHtml,
} from './analyze';
export { crawlHrefsFromHtml, enrichLegalRisk } from './fetch-pages';
export { priorityOf } from './fix-library';
export { parseLegalRisk } from './guard';
export { applyLegalFixToQuinnContext, legalFixFinding } from './quinn';
export { legalRiskSummaryText } from './summary';
export type {
  LegalRiskEvidence,
  LegalRiskFix,
  LegalRiskPlatform,
  LegalRiskResult,
  LegalRiskSignal,
  LegalRiskStatus,
} from './types';

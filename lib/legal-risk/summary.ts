// Counts only. A percentage over these signals would read as a compliance score.

export function legalRiskSummaryText(signals: { status: string }[]): string {
  const clear = signals.filter((s) => s.status === 'pass').length;
  const review = signals.filter((s) => s.status === 'warn').length;
  const notAssessed = signals.filter((s) => s.status === 'not_assessable').length;
  const parts = [`${clear} of ${signals.length} signals clear`];
  if (review) parts.push(`${review} to review`);
  if (notAssessed) parts.push(`${notAssessed} not assessed`);
  return parts.join(' · ');
}

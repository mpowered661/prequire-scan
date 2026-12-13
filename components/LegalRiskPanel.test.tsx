import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LegalRiskPanel } from './LegalRiskPanel';
import { analyzeLegalRisk } from '@/lib/legal-risk/analyze';

const HTML = `<!doctype html><html><body>
  <a href="/privacy">Privacy</a>
  <p>We are guaranteed the best in the world.</p>
  <form action="/contact"><input type="email" name="email"></form>
</body></html>`;

describe('LegalRiskPanel', () => {
  const result = analyzeLegalRisk(HTML);

  it('shows the disclaimer, counts, and evidence, and no score bar', () => {
    const html = renderToStaticMarkup(<LegalRiskPanel result={result} />);
    expect(html).toContain('Website Legal-Risk Signals (static HTML)');
    expect(html).toContain('not legal advice');
    expect(html).toContain('static HTML cannot confirm pre-consent blocking');
    expect(html).toContain('Policy links');
    expect(html).toContain('best in the world');
    expect(html).toContain('review');
    expect(html).not.toContain('width:');
    expect(html).not.toMatch(/>\s*\d+\s*\/\s*100\s*</);
  });

  it('renders a compact summary for the overview list', () => {
    const html = renderToStaticMarkup(<LegalRiskPanel result={result} variant="summary" />);
    expect(html).toContain('Legal-risk signals (static HTML)');
    expect(html).toContain('of 5 signals clear');
    expect(html).toContain('not legal advice');
    expect(html).not.toContain('Policy links');
  });

  it('renders nothing for a missing or scored blob', () => {
    expect(renderToStaticMarkup(<LegalRiskPanel result={undefined} />)).toBe('');
    expect(renderToStaticMarkup(<LegalRiskPanel result={{ ...result, score: 10 }} />)).toBe('');
  });
});

import { describe, expect, it } from 'vitest';
import {
  LEGAL_RISK_DISCLAIMER,
  LEGAL_RISK_VERSION,
  PRE_CONSENT_BLOCKING_LIMIT,
  analyzeLegalRisk,
} from './analyze';
import { parseLegalRisk } from './guard';
import { legalRiskSummaryText } from './summary';
import type { LegalRiskSignal } from './types';

const IDS = [
  'policy_links',
  'trackers_and_consent',
  'form_consent',
  'business_contact',
  'testimonials_and_superlatives',
  'accessibility_overlay',
  'builder_shortcodes',
] as const;

function analyze(html: string) {
  return analyzeLegalRisk(html);
}

function signal(html: string, id: (typeof IDS)[number]): LegalRiskSignal {
  const found = analyze(html).signals.find((s) => s.id === id);
  if (!found) throw new Error(`missing signal ${id}`);
  return found;
}

const VERDICT = /\b(illegal|unlawful|violation|non-compliant|noncompliant|lawsuit|guilty)\b/i;

function page(body: string, head = ''): string {
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
}

describe('legal-risk result contract', () => {
  it('returns the signal set, with a disclaimer and no score', () => {
    const result = analyze(page('<h1>Hello</h1>'));
    expect(result.signals.map((s) => s.id)).toEqual([...IDS]);
    expect(result.disclaimer).toBe(LEGAL_RISK_DISCLAIMER);
    expect(result.disclaimer).toMatch(/not legal advice/i);
    expect(result.disclaimer).toContain(PRE_CONSENT_BLOCKING_LIMIT);
    expect(result.meta).toEqual({
      engine_version: LEGAL_RISK_VERSION,
      method: 'static_html_pattern_match',
      platform: 'html',
    });
    expect(result).not.toHaveProperty('score');
    for (const s of result.signals) {
      expect(s).not.toHaveProperty('score');
      expect(['pass', 'warn', 'not_assessable']).toContain(s.status);
    }
    expect(JSON.stringify(result)).not.toMatch(VERDICT);
  });

  it('does not throw on empty, broken, or non-html input', () => {
    for (const html of ['', '<div>', '<a href="/privacy">Privacy', null as unknown as string]) {
      const result = analyze(html);
      expect(result.signals).toHaveLength(7);
    }
  });

  it('summary text is counts, not a percentage', () => {
    const text = legalRiskSummaryText(analyze(page('<p>Hi</p>')).signals);
    expect(text).toMatch(/\d of 7 signals clear/);
    expect(text).not.toMatch(/%|\b100\b/);
  });

  it('round-trips through the storage guard, and a score is rejected', () => {
    const result = analyze(page('<a href="/privacy">Privacy</a>'));
    expect(parseLegalRisk(JSON.parse(JSON.stringify(result)))).toEqual(result);
    expect(parseLegalRisk(undefined)).toBeNull();
    expect(parseLegalRisk(null)).toBeNull();
    expect(parseLegalRisk('clear')).toBeNull();
    expect(parseLegalRisk({ ...result, score: 80 })).toBeNull();
    expect(parseLegalRisk({ ...result, disclaimer: 'You are compliant.' })).toBeNull();
    const badStatus = JSON.parse(JSON.stringify(result)) as { signals: { status: string }[] };
    badStatus.signals[0].status = 'fail';
    expect(parseLegalRisk(badStatus)).toBeNull();
  });
});

describe('policy links', () => {
  it('finds all four from hrefs and short link text, including a combined label', () => {
    const html = page(`
      <a href="/privacy">Learn more</a>
      <a href="/legal/terms-of-service">Read this</a>
      <a href="/legal/cookies">Cookies</a>
      <footer><a href="/pages/returns">Refunds</a></footer>
    `);
    const s = signal(html, 'policy_links');
    expect(s.status).toBe('pass');
    expect(s.evidence.map((e) => e.signal)).toEqual([
      'policy:privacy', 'policy:terms', 'policy:cookie', 'policy:refund',
    ]);
    expect(s.evidence[0].source).toBe('/privacy');
  });

  it('counts one link toward every policy its text names', () => {
    const s = signal(page('<a href="/legal">Privacy &amp; Cookie Policy</a>'), 'policy_links');
    expect(s.evidence.map((e) => e.signal)).toEqual(expect.arrayContaining(['policy:privacy', 'policy:cookie']));
    expect(s.status).toBe('pass');
    expect(s.detail).toMatch(/not found: terms/i);
    expect(s.detail).toMatch(/not marked for review/i);
    expect(s.detail).toMatch(/informational only/i);
  });

  it('reports each missing policy when no links exist', () => {
    const s = signal(page('<p>We care about your privacy and offer refunds.</p>'), 'policy_links');
    expect(s.status).toBe('warn');
    expect(s.evidence).toEqual([]);
    expect(s.detail).toMatch(/no privacy policy link/i);
    expect(s.detail).toMatch(/not found: terms/i);
    expect(s.detail).toMatch(/informational only/i);
  });

  it('ignores a long article title and non-policy cookie or privacy links', () => {
    const html = page(`
      <a href="/blog/privacy-law-update">A long essay about privacy policy reform across several states this year</a>
      <a href="/blog/in-terms-of-seo">In terms of SEO this is a guide</a>
      <a href="/cookie-settings">Cookie settings</a>
      <a href="#">Accept cookies</a>
      <button>Accept cookies</button>
      <a href="/privacy-choices">Your Privacy Choices</a>
      <a href="/blog/returns-on-investment">Returns on investment</a>
    `);
    const s = signal(html, 'policy_links');
    expect(s.evidence).toEqual([]);
    expect(s.status).toBe('warn');
  });

  it('still reads a privacy link out of unclosed markup', () => {
    const s = signal('<div><a href="/privacy">Privacy', 'policy_links');
    expect(s.evidence.map((e) => e.signal)).toContain('policy:privacy');
  });
});

describe('trackers and consent', () => {
  it('passes when no listed script is present and still states the pre-consent limit', () => {
    const html = page('<p>We use Google Analytics and the Meta Pixel in our marketing copy.</p>');
    const s = signal(html, 'trackers_and_consent');
    expect(s.status).toBe('pass');
    expect(s.evidence).toEqual([]);
    expect(s.detail).toContain(PRE_CONSENT_BLOCKING_LIMIT);
    expect(s.detail).toMatch(/cookie consent manager: not found/i);
    expect(s.detail).toMatch(/opt-out link: not found/i);
  });

  it('does not treat a product SKU or a gtag host as Google Tag Manager', () => {
    const html = page(
      '<script>var sku = "G-100000";</script><p>Model G-100000 shipped.</p>',
      '<script src="https://www.googletagmanager.com/gtag/js?id=G-TEST1234"></script>',
    );
    const s = signal(html, 'trackers_and_consent');
    expect(s.evidence.map((e) => e.signal)).toEqual(['tracker:google_analytics']);
    expect(s.detail).toMatch(/Google Analytics/);
    expect(s.detail).not.toMatch(/Tag Manager/);
  });

  it('detects GA, GTM, Meta Pixel, and a chat widget from scripts, noscript, and pixels', () => {
    const html = page(`
      <script>gtag('config', 'G-ABCDEF12');</script>
      <script src="https://www.googletagmanager.com/gtm.js?id=GTM-ABCD"></script>
      <noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-ABCD"></iframe></noscript>
      <script src="https://connect.facebook.net/en_US/fbevents.js"></script>
      <script>fbq('init', '1');</script>
      <img src="https://www.facebook.com/tr?id=1" alt="">
      <script src="https://widget.intercom.io/widget/abc"></script>
    `);
    const s = signal(html, 'trackers_and_consent');
    expect(s.status).toBe('warn');
    expect(s.evidence.map((e) => e.signal)).toEqual(expect.arrayContaining([
      'tracker:google_analytics',
      'tracker:google_tag_manager',
      'tracker:meta_pixel',
      'chat:intercom',
    ]));
    expect(s.detail).toContain(PRE_CONSENT_BLOCKING_LIMIT);
  });

  it('names a CMP and a California opt-out link without clearing the tracker', () => {
    const html = page(`
      <script src="https://cdn.cookielaw.org/scripttemplates/otSDKStub.js"></script>
      <script async src="https://www.googletagmanager.com/gtag/js?id=UA-12345-1"></script>
      <a href="/do-not-sell">Your Privacy Choices</a>
    `);
    const s = signal(html, 'trackers_and_consent');
    expect(s.status).toBe('warn');
    expect(s.evidence.map((e) => e.signal)).toEqual(expect.arrayContaining([
      'tracker:google_analytics',
      'cmp:onetrust',
      'opt_out',
    ]));
    expect(s.detail).toMatch(/Cookie consent manager: OneTrust/);
    expect(s.detail).toMatch(/Your Privacy Choices/);
    expect(s.detail).toContain(PRE_CONSENT_BLOCKING_LIMIT);
    expect(JSON.stringify(s)).not.toMatch(VERDICT);
  });

  it('records a CMP class and says when the opt-out link is absent', () => {
    const html = page(`
      <div id="optanon-banner" class="cookieconsent"></div>
      <script src="https://code.tidio.co/widget.js"></script>
    `);
    const s = signal(html, 'trackers_and_consent');
    expect(s.status).toBe('warn');
    expect(s.detail).toMatch(/Cookie consent manager: OneTrust, cookieconsent|cookieconsent, OneTrust/);
    expect(s.detail).toMatch(/opt-out link: not found/i);
    expect(s.evidence.map((e) => e.signal)).toContain('chat:tidio');
  });

  it('detects a GTM noscript iframe and a Meta pixel image on their own', () => {
    const gtm = signal(
      page('<noscript><iframe src="https://www.googletagmanager.com/ns.html?id=GTM-NOSCRIPT"></iframe></noscript>'),
      'trackers_and_consent',
    );
    expect(gtm.evidence.map((e) => e.signal)).toContain('tracker:google_tag_manager');

    const pixel = signal(
      page('<img src="https://www.facebook.com/tr?id=99&ev=PageView" alt="">'),
      'trackers_and_consent',
    );
    expect(pixel.evidence.map((e) => e.signal)).toEqual(['tracker:meta_pixel']);
    expect(pixel.detail).toContain(PRE_CONSENT_BLOCKING_LIMIT);
  });

  it('detects UA ids and does not treat a bare G- id in a script as Analytics', () => {
    expect(signal(page('<script>window.id = "UA-99999-1";</script>'), 'trackers_and_consent').evidence
      .map((e) => e.signal)).toContain('tracker:google_analytics');
    expect(signal(page('<script>var sku = "G-100000";</script>'), 'trackers_and_consent').status).toBe('pass');
  });
});

describe('form consent checkboxes', () => {
  it('passes when the page has no form, and ignores search and login forms', () => {
    expect(signal(page('<p>No form</p>'), 'form_consent').status).toBe('pass');
    const html = page(`
      <form role="search" action="/search"><input type="search" name="q"></form>
      <form action="/login"><input type="email" name="email"><input type="password"></form>
      <input type="email" name="loose">
    `);
    const s = signal(html, 'form_consent');
    expect(s.status).toBe('pass');
    expect(s.evidence).toEqual([]);
    expect(s.detail).toMatch(/no lead, contact, or email form/i);
  });

  it('warns when a lead or email form has no explicit consent checkbox', () => {
    const contact = signal(page(`
      <form action="/contact" id="lead">
        <textarea name="message"></textarea>
        <button>Send</button>
      </form>
    `), 'form_consent');
    expect(contact.status).toBe('warn');
    expect(contact.evidence[0].signal).toBe('form_missing_consent');
    expect(contact.evidence[0].source).toBe('/contact');

    const newsletter = signal(page('<form action="/newsletter"><input type="email" name="email"></form>'), 'form_consent');
    expect(newsletter.status).toBe('warn');
  });

  it('accepts a visible consent checkbox and rejects remember-me or hidden boxes', () => {
    const ok = signal(page(`
      <form action="/contact">
        <input type="email" name="email">
        <label><input type="checkbox" class="sr-only"> I agree to the privacy policy</label>
      </form>
    `), 'form_consent');
    expect(ok.status).toBe('pass');
    expect(ok.evidence[0].snippet).toMatch(/I agree to the privacy policy/);

    const remember = signal(page(`
      <form action="/contact">
        <input type="email" name="email">
        <label><input type="checkbox"> Remember me</label>
      </form>
    `), 'form_consent');
    expect(remember.status).toBe('warn');
    expect(remember.evidence[0].snippet).toMatch(/Remember me/);

    const hidden = signal(page(`
      <form action="/quote">
        <input type="email" name="email">
        <label><input type="checkbox" hidden> I agree</label>
        <input type="checkbox" style="display:none" aria-label="I accept the terms of service">
      </form>
    `), 'form_consent');
    expect(hidden.status).toBe('warn');
  });

  it('reads consent text beside a checkbox that is not wrapped in a label', () => {
    const beside = signal(page(`
      <form action="/contact">
        <input type="email" name="email">
        <div><input type="checkbox"><span>I agree to the privacy policy</span></div>
      </form>
    `), 'form_consent');
    expect(beside.status).toBe('pass');

    const earlierCopy = signal(page(`
      <form action="/contact">
        <input type="email" name="email">
        <div>
          <p>Read our privacy policy</p>
          <input type="checkbox"> Remember me
        </div>
      </form>
    `), 'form_consent');
    expect(earlierCopy.status).toBe('warn');
    expect(earlierCopy.evidence[0].snippet).toMatch(/Remember me/);
    expect(earlierCopy.evidence[0].snippet).not.toMatch(/privacy policy/);
  });

  it('warns when only one of two in-scope forms has consent, and counts a signup form', () => {
    const html = page(`
      <form action="/signup">
        <input type="email" name="email">
        <input type="password">
        <label><input type="checkbox"> I agree to the terms of service</label>
      </form>
      <form action="/demo"><input type="email" name="email"></form>
    `);
    const s = signal(html, 'form_consent');
    expect(s.status).toBe('warn');
    expect(s.detail).toMatch(/1 of 2/);
    expect(s.evidence.map((e) => e.signal)).toEqual(['form_missing_consent', 'form_consent_present']);
  });
});

describe('visible business contact details', () => {
  it('passes when any one channel is present and names the ones that are missing', () => {
    const address = signal(page('<address>123 Main Street, Austin, TX 78701</address>'), 'business_contact');
    expect(address.status).toBe('pass');
    expect(address.evidence.map((e) => e.signal)).toContain('contact:address');
    expect(address.detail).toMatch(/Not found: phone, business email, contact-page link/);

    const phone = signal(page('<a href="tel:+1-555-010-1234">Call</a>'), 'business_contact');
    expect(phone.evidence.find((e) => e.signal === 'contact:phone')?.source).toMatch(/^tel:/);

    const email = signal(page('<p>Write hello@acme.test today.</p>'), 'business_contact');
    expect(email.evidence.find((e) => e.signal === 'contact:email')?.snippet).toBe('hello@acme.test');

    const link = signal(page('<a href="/contact">Contact us</a>'), 'business_contact');
    expect(link.status).toBe('pass');
    expect(link.evidence.map((e) => e.signal)).toContain('contact:page');
  });

  it('warns when nothing visible qualifies, including script-only and placeholder emails', () => {
    const html = page(
      '<p>No way to reach us.</p>',
      `<script type="application/ld+json">{"@type":"PostalAddress","streetAddress":"123 Main Street","telephone":"(555) 010-9999","email":"hidden@acme.test"}</script>`,
    );
    const s = signal(html, 'business_contact');
    expect(s.status).toBe('warn');
    expect(s.evidence).toEqual([]);
    expect(s.detail).toMatch(/JSON-LD are not treated as visible/);

    const denied = signal(page('<a href="mailto:noreply@acme.test">noreply@acme.test</a><p>user@example.com</p>'), 'business_contact');
    expect(denied.evidence.map((e) => e.signal)).not.toContain('contact:email');
  });

  it('reads a PO Box, a visible phone, and a mailto that is not a noreply address', () => {
    const html = page(`
      <p>P.O. Box 42, Austin, TX</p>
      <p>Call (555) 010-1234</p>
      <a href="mailto:hello@acme.test?subject=Hi">Email</a>
    `);
    const s = signal(html, 'business_contact');
    expect(s.status).toBe('pass');
    expect(s.evidence.map((e) => e.signal)).toEqual(expect.arrayContaining([
      'contact:address', 'contact:phone', 'contact:email',
    ]));
    expect(s.evidence.find((e) => e.signal === 'contact:email')?.snippet).toBe('hello@acme.test');
  });
});

describe('testimonials and superlatives', () => {
  it('passes on ordinary prose and ordinary blockquotes', () => {
    const html = page(`
      <p>The best way to boil water is slowly. Our team is good.</p>
      <blockquote>To be or not to be.</blockquote>
      <script>var claim = "guaranteed best in the world";</script>
    `);
    const s = signal(html, 'testimonials_and_superlatives');
    expect(s.status).toBe('pass');
    expect(s.evidence).toEqual([]);
    expect(s.detail).toMatch(/SuperLative phrases|Superlative phrases/i);
    expect(s.detail).toMatch(/#1/);
    expect(s.detail).toMatch(/not a finding that a claim is false|No anonymous attribution/);
  });

  it('quotes anonymous and unattributed testimonials and leaves a named one alone', () => {
    const html = page(`
      <blockquote class="testimonial"><p>Wonderful care.</p><span class="author">Jane Doe</span></blockquote>
      <div class="testimonial"><p>Five stars.</p><span class="author">Anonymous</span></div>
      <div id="customer-review"><p>Life changing.</p><span>Satisfied Customer</span></div>
      <blockquote>They asked to be listed as Anonymous.</blockquote>
    `);
    const s = signal(html, 'testimonials_and_superlatives');
    expect(s.status).toBe('warn');
    const kinds = s.evidence.map((e) => e.signal);
    expect(kinds).toContain('testimonial:anonymous');
    expect(kinds).toContain('testimonial:unattributed');
    expect(s.evidence.some((e) => /Jane Doe/.test(e.snippet))).toBe(false);
    expect(s.evidence.find((e) => e.signal === 'testimonial:unattributed')?.snippet).toMatch(/Life changing/);
    expect(s.detail).toMatch(/not a finding that a claim is false/);
  });

  it('reports each requested superlative with the matched snippet and skips code blocks', () => {
    const html = page(`
      <p>We are the #1 clinic and the best in the world. Results are guaranteed and 100% risk-free. Unbeatable.</p>
      <p>Voted best in the industry. World's best bread.</p>
      <pre>#1 guaranteed</pre>
    `);
    const s = signal(html, 'testimonials_and_superlatives');
    expect(s.status).toBe('warn');
    const kinds = s.evidence.map((e) => e.signal);
    expect(kinds).toEqual(expect.arrayContaining([
      'superlative:number_one',
      'superlative:best_in_the_world',
      'superlative:guaranteed',
      'superlative:risk_free',
      'superlative:unbeatable',
      'superlative:best_in_class',
    ]));
    const numberOne = s.evidence.find((e) => e.signal === 'superlative:number_one');
    expect(numberOne?.snippet).toMatch(/#1/);
    expect(s.evidence.some((e) => e.snippet.includes('#1 guaranteed') && e.snippet.startsWith('#1'))).toBe(false);
    expect(JSON.stringify(s)).not.toMatch(VERDICT);
  });

  it('does not flag the word best on its own or a guarantee that lives only in a script', () => {
    const s = signal(page('<p>This is the best coffee in town.</p><script>guaranteed()</script>'), 'testimonials_and_superlatives');
    expect(s.status).toBe('pass');
  });
});

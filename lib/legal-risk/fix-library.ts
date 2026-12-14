import type { LegalRiskFix, LegalRiskPlatform } from './types';

// Fix text keyed by finding id. Steps tell a site owner what to change.
// They are not a legal opinion and they do not say a page is compliant.

export interface LibraryFix {
  priority: number;
  why: string;
  fix: LegalRiskFix;
}

const PLATFORMS: LegalRiskPlatform[] = ['wordpress', 'wix', 'squarespace', 'html'];

function steps(partial: Partial<Record<LegalRiskPlatform, string[]>> & { html: string[] }): Record<LegalRiskPlatform, string[]> {
  const html = partial.html;
  const out = {} as Record<LegalRiskPlatform, string[]>;
  for (const platform of PLATFORMS) out[platform] = partial[platform] ?? html;
  return out;
}

const FOOTER_SNIPPET = `<nav aria-label="Legal">
  <a href="/privacy-policy/">Privacy Policy</a>
  <a href="/terms/">Terms of Service</a>
  <a href="/privacy-policy/#cookies">Cookie Policy</a>
</nav>`;

const CONSENT_SNIPPET = `<div class="consent">
  <input type="checkbox" id="email-consent" name="email_consent" value="yes">
  <label for="email-consent">
    Yes, send me follow-up emails from [Business Name]. I can unsubscribe at any time.
    See our <a href="/privacy-policy/">Privacy Policy</a>.
  </label>
</div>`;

const SMS_SNIPPET = `<div class="consent">
  <input type="checkbox" id="sms-consent" name="sms_consent" value="yes">
  <label for="sms-consent">
    I agree to receive text messages from [Business Name] about my request.
    Message frequency varies. Message and data rates may apply.
    Reply STOP to opt out, HELP for help.
    See our <a href="/privacy-policy/">Privacy Policy</a> and <a href="/terms/">Terms</a>.
  </label>
</div>`;

const COOKIEYES_SNIPPET = `<script id="cookieyes" src="https://cdn-cookieyes.com/client_data/YOUR_ID/script.js"></script>
<script type="text/plain" data-cookieyes="cookieyes-analytics" src="https://www.googletagmanager.com/gtag/js?id=G-XXXXXXX"></script>`;

const OPT_OUT_SNIPPET = `<a href="#" class="cky-banner-element">Do Not Sell or Share My Personal Information</a>`;

const CONTACT_SNIPPET = `<address>[Business Name] · [City, State] · <a href="[email]">[email]</a></address>`;

function entry(
  id: string,
  priority: number,
  title: string,
  why: string,
  platformSteps: Partial<Record<LegalRiskPlatform, string[]>> & { html: string[] },
  verify: string,
  snippet?: string,
): LibraryFix {
  return {
    priority,
    why,
    fix: {
      id,
      title,
      steps_by_platform: steps(platformSteps),
      ...(snippet ? { snippet } : {}),
      verify,
    },
  };
}

export const FIXES = {
  'legal:placeholder_link': entry(
    'legal:placeholder_link',
    1,
    'Placeholder or broken legal link',
    'If a form or footer asks people to agree to terms, and the link goes to a placeholder or a missing page, the agreement points to nothing. Carriers reviewing SMS registration often check that the terms and privacy links in the opt-in open.',
    {
      wordpress: [
        'Open the form. For a LeadConnector form, edit it in HighLevel: Sites > Forms > Builder.',
        'Click the terms or privacy link and replace the placeholder URL with your real page. Save, reload, and click the link.',
        'HighLevel form: Sites > Forms > Builder > select the Terms & Conditions element > edit the link URL > Save.',
      ],
      html: [
        'Find the link in the form or footer HTML and change the href to a real page on your site.',
        'Use a footer nav that points at your privacy policy, terms, and cookie section.',
      ],
    },
    'Click every legal link on the page. Each one must open a real page on your own site.',
    FOOTER_SNIPPET,
  ),
  'legal:form_placeholder_link': entry(
    'legal:form_placeholder_link',
    1,
    'Form terms link goes to a placeholder',
    'If a form asks people to agree to terms, and the terms link goes to a placeholder or a missing page, the agreement points to nothing. Carriers reviewing SMS registration often check that the terms and privacy links in the opt-in open.',
    {
      wordpress: [
        'Open the form. For a LeadConnector form, edit it in HighLevel: Sites > Forms > Builder.',
        'Click the terms & conditions link and replace the placeholder URL with your real terms URL. Save, reload the page, and click the link.',
        'HighLevel form: Sites > Forms > Builder > select the Terms & Conditions element > edit the link URL > Save.',
      ],
      html: [
        'Find the terms link in the form HTML and change the href to your real terms page.',
        'Point the privacy link at your privacy policy as well.',
      ],
    },
    'Click every legal link in the form. Each one must open a real page on your own site.',
    FOOTER_SNIPPET,
  ),
  'legal:opt_out_no_destination': entry(
    'legal:opt_out_no_destination',
    1,
    'Opt-out link has no destination',
    'California residents often look for a way to opt out of sale or sharing, labeled “Your Privacy Choices” or “Do Not Sell or Share My Personal Information”. A link whose href is javascript:void(0) may do nothing when clicked.',
    {
      wordpress: [
        'In the CookieYes dashboard, enable the opt-out / “Do Not Sell” option and use the link or shortcode it provides, so the footer link opens the CookieYes preferences.',
        'In Appearance > Editor > Footer, select the link and set its URL to the consent-preferences trigger your consent tool documents.',
      ],
      html: [
        'Replace javascript:void(0) with the consent tool’s trigger.',
        'For CookieYes, a revisit trigger uses the cky-banner-element class. Confirm the markup against current CookieYes docs before you ship it.',
      ],
    },
    'Click the footer link. The consent choices must open.',
    OPT_OUT_SNIPPET,
  ),
  'legal:sms_form_consent': entry(
    'legal:sms_form_consent',
    2,
    'SMS form is missing consent wording or working legal links',
    'A form that collects a phone number for text messages should say what the person is agreeing to, and its terms and privacy links should open real pages. SMS providers usually require that opt-in wording.',
    {
      wordpress: [
        'On a WordPress form, add a required checkbox that is unchecked by default, with the consent label below.',
        'HighLevel form: add a Terms & Conditions or checkbox element with the consent text, and link Privacy Policy and Terms to real pages.',
      ],
      wix: ['On the Wix form, add a checkbox field with the consent text. Leave it unchecked by default.'],
      squarespace: ['On the Squarespace form, add a checkbox field with the consent text. Leave it unchecked by default.'],
      html: ['Add a checkbox and a label tied to it. Link the words Privacy Policy and Terms to real pages on your site.'],
    },
    'The checkbox is visible, unchecked by default, has a label tied to it, and both links open real pages.',
    SMS_SNIPPET,
  ),
  'legal:trackers_consent': entry(
    'legal:trackers_consent',
    3,
    'Trackers need a review of consent',
    'Analytics, ads, and chat scripts can set cookies or send identifiers as soon as the page loads. Some laws and many consent tools expect non-essential scripts to wait for the visitor’s choice. The scanner cannot prove from static HTML whether scripts wait, so this stays a review item.',
    {
      wordpress: [
        'Install and activate the CookieYes plugin (or keep the CDN script), turn on Google Consent Mode, and assign analytics and ads scripts to the Analytics or Advertisement category so they are blocked until consent.',
        'If you use Google Tag Manager, set Consent Mode defaults to denied before Tag Manager loads.',
      ],
      wix: ['Open Settings > Privacy & Cookies > Cookie consent banner, and turn on blocking for non-essential apps where Wix offers it.'],
      squarespace: ['Open Settings > Cookies & Visitor Data > Cookie banner, and choose a banner that asks for consent where Squarespace offers it.'],
      html: [
        'Load the consent manager script before other third-party scripts.',
        'Mark blocked scripts with the consent manager’s attributes so they do not run until the visitor chooses.',
      ],
    },
    'Open the site in a private window, do not click the banner, open DevTools > Network, and confirm there are no requests to google-analytics.com, analytics.google.com, doubleclick.net, or facebook.com/tr before you accept.',
    COOKIEYES_SNIPPET,
  ),
  'legal:missing_privacy': entry(
    'legal:missing_privacy',
    4,
    'Privacy policy link not found',
    'People and platforms expect to find out what data a site collects. Many ad, analytics, and SMS providers ask for a reachable privacy policy.',
    {
      wordpress: [
        'Settings > Privacy lets you pick or create a Privacy Policy page. WordPress can add it to the footer if the theme supports it.',
        'Otherwise open Appearance > Editor (or Menus) > Footer and add a link to the Privacy Policy page.',
      ],
      wix: ['Add a page named Privacy Policy, then add a text link in the footer and link it to that page.'],
      squarespace: ['Add a page named Privacy Policy in the Not Linked section, then edit the footer and add a link to it.'],
      html: ['Add the footer nav below to every page, with a link to your privacy policy.'],
    },
    'The footer on the homepage shows Privacy Policy and the link opens.',
    FOOTER_SNIPPET,
  ),
  'legal:form_missing_consent': entry(
    'legal:form_missing_consent',
    5,
    'Form is missing a consent checkbox',
    'A form that collects email or phone should tell people what they are agreeing to, especially for marketing email or text messages. SMS providers usually require clear opt-in wording.',
    {
      wordpress: [
        'On a WordPress form or form plugin, add a required checkbox field with the label below, unchecked by default.',
        'HighLevel form: add a Terms & Conditions or checkbox element with consent text, and link Privacy Policy and Terms to real pages.',
      ],
      wix: ['On the Wix form, add a checkbox field with the consent text. Leave it unchecked by default.'],
      squarespace: ['On the Squarespace form, add a checkbox field with the consent text. Leave it unchecked by default.'],
      html: ['Add a checkbox and a label tied to it. The label should name what messages the person may receive and link to your privacy policy.'],
    },
    'The checkbox is visible, unchecked by default, has a label tied to it, and the privacy link opens a real page.',
    CONSENT_SNIPPET,
  ),
  'legal:embedded_form': entry(
    'legal:embedded_form',
    5,
    'Embedded form was not checked',
    'The form is loaded from another service, so the scanner could not read its consent wording or its links. This is not a clear result.',
    {
      html: [
        'Open the page and look at the embedded form.',
        'Confirm the consent wording is visible and that its terms and privacy links open real pages on your site.',
        'If the form is edited in HighLevel, open Sites > Forms > Builder and check the same wording and links there.',
      ],
    },
    'On the live page, the form shows consent wording and every legal link opens a real page.',
  ),
  'legal:missing_terms': entry(
    'legal:missing_terms',
    6,
    'Terms link not found',
    'Terms set the rules for using the site and for services sold through it. SMS opt-in forms usually link to terms. A form was found, so a terms link is often expected.',
    {
      wordpress: [
        'Create a Terms of Service page. Settings does not assign terms the way it assigns a privacy policy, so add the page yourself and link it from the footer (Appearance > Editor or Menus > Footer).',
        'If the business sends SMS, describe the messages, how often they are sent, that message and data rates may apply, and how to reply STOP or HELP.',
      ],
      wix: ['Add a page named Terms of Service, then add a text link in the footer and link it to that page.'],
      squarespace: ['Add a page named Terms of Service in the Not Linked section, then edit the footer and add a link to it.'],
      html: ['Add a Terms of Service link to the footer of every page. If you send SMS, the page should describe the messages and how to reply STOP or HELP.'],
    },
    'The footer shows Terms and the link opens a real page.',
    FOOTER_SNIPPET,
  ),
  'legal:missing_cookie': entry(
    'legal:missing_cookie',
    6,
    'Cookie policy link not found',
    'A cookie notice tells visitors which cookies and third parties are used. A section inside the privacy policy is enough when a link points at it. A tracker or chat script was found, so a cookie link is often expected.',
    {
      wordpress: [
        'Add a Cookies link in the footer that points at the cookie section of the privacy policy, for example /privacy-policy/#cookies.',
        'In CookieYes, point the banner at that same section.',
      ],
      wix: ['Add a Cookies link in the footer that points at the cookie section of your privacy policy.'],
      squarespace: ['Add a Cookies link in the footer that points at the cookie section of your privacy policy.'],
      html: ['Add a Cookies link in the footer pointing at the cookie section of the privacy policy.'],
    },
    'The footer Cookies link opens the cookie section.',
    FOOTER_SNIPPET,
  ),
  'legal:missing_refund': entry(
    'legal:missing_refund',
    6,
    'Refund policy link not found',
    'A cart or checkout was found. Stores often link a refund or returns policy next to the other legal links so buyers can read it before they pay.',
    {
      wordpress: [
        'Create a Refund Policy page and add it to the footer (Appearance > Editor or Menus > Footer).',
        'WooCommerce can also show a returns note on the checkout page. Link that note to the same page.',
      ],
      wix: ['Add a Refund Policy page and link it from the footer and from the checkout page if the store settings allow it.'],
      squarespace: ['Add a Refund Policy page in the Not Linked section, then link it from the footer.'],
      html: ['Add a Refund Policy link in the footer next to your other legal links.'],
    },
    'The refund link opens a real page that describes how returns work.',
  ),
  'legal:claims': entry(
    'legal:claims',
    7,
    'Claims wording or testimonial attribution',
    'Claims like “certified”, “guaranteed”, “proven”, “#1”, or “compliant” can be read as promises. Endorsement rules generally expect testimonials to reflect real customers and typical results. “ADA compliant” or “WCAG compliant” claims can draw complaints if the site does not meet them. This is a wording signal, not a finding that a claim is false.',
    {
      html: [
        'Replace the claim with what was actually done and how it was checked.',
        '“certified AEO audits” can become “AEO audits using a published checklist” unless a real certification exists and can be named.',
        '“guarantee the infrastructure” can become “we build the infrastructure”.',
        '“ADA-compliant website rebuilds” or “WCAG 2.2 AA compliant” can become “built and tested against WCAG 2.2 AA with automated checks plus manual keyboard and screen-reader checks”.',
        'For a testimonial, add the person’s name with their permission, or remove the quote.',
      ],
    },
    'Search the page for the flagged phrase. It should be gone or qualified.',
  ),
  'legal:missing_contact': entry(
    'legal:missing_contact',
    8,
    'Business contact details not found',
    'Visitors, and some platforms, look for a real way to reach the business. A contact page link, a city, or an email or phone in the footer is often enough for this check.',
    {
      wordpress: ['Edit the footer in Appearance > Editor (or the theme customizer) and add the business name, city, and an email, phone, or contact page link.'],
      wix: ['Edit the footer and add the business name, city, and an email, phone, or contact page link.'],
      squarespace: ['Edit the footer and add the business name, city, and an email, phone, or contact page link.'],
      html: ['Add an address line in the footer with the business name, city, and a way to write or call.'],
    },
    'The footer shows a way to reach the business, and the link opens.',
    CONTACT_SNIPPET,
  ),
  'legal:overlay': entry(
    'legal:overlay',
    9,
    'Accessibility overlay script found',
    'An accessibility overlay script was found. This is informational. Overlay scripts add a toolbar on top of a page. Review whether you still want the script. This check does not say the page meets or misses any standard.',
    {
      wordpress: [
        'Search Plugins and the theme footer for the overlay script (accessiBe, UserWay, or a similar host).',
        'Remove the plugin or the script tag if you no longer want the toolbar. Leave it if you still want it.',
      ],
      wix: ['Open Settings > Custom Code, or the app market listing, and remove the overlay app if you no longer want the toolbar.'],
      squarespace: ['Open Settings > Advanced > Code Injection and remove the overlay script if you no longer want the toolbar.'],
      html: ['Find the script tag for the overlay host and remove it if you no longer want the toolbar.'],
    },
    'Search the page source for the overlay host. Remove the script only if you decided you do not want the toolbar.',
  ),
  'legal:shortcode': entry(
    'legal:shortcode',
    9,
    'Unrendered builder shortcode',
    'Text that looks like a builder shortcode, such as [et_pb_, is visible in the page. The builder did not turn it into HTML, so visitors may see the shortcode. This is informational.',
    {
      wordpress: [
        'Open the page in the builder that owns the shortcode and update or remove the module.',
        'If the shortcode was pasted into a text block, delete the raw shortcode or move it into the builder module that renders it.',
      ],
      html: ['Delete the visible shortcode text, or replace it with the HTML the builder should have rendered.'],
    },
    'Search the page for the shortcode text. It should be gone, or the builder should render it as normal content.',
  ),
} satisfies Record<string, LibraryFix>;

export type FixId = keyof typeof FIXES;

export function priorityOf(id: string): number | undefined {
  return (FIXES as Record<string, LibraryFix>)[id]?.priority;
}

export function libraryFix(id: FixId): LibraryFix {
  return FIXES[id];
}

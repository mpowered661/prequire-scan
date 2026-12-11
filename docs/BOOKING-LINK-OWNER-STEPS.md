# "Book a 30-minute call" link: owner steps

The /scan results page shows a **Book a 30-minute call with Prequire (opens in a new tab)** link next to "Fix these gaps". The link appears only when `NEXT_PUBLIC_BOOKING_URL` holds a valid HighLevel booking URL. Until then, the page renders nothing in its place.

Every step below is an owner action. Claude has no access to HighLevel or Vercel settings.

## 1. Create the 30-minute calendar in HighLevel

1. In the Prequire sub-account, open **Settings → Calendars**, or **Calendars → Calendar Settings**.
2. Create a calendar. A simple personal booking calendar is enough, or use an Unassigned Booking calendar if you want a custom URL slug.
3. Set the meeting length to 30 minutes, then set your availability, buffers and the confirmation and reminder notifications you want.
4. Optional: set a readable slug, such as `/30-minute-call`. HighLevel warns that changing a slug later can break links that were already shared.
5. Save the calendar.

## 2. Copy its booking link

1. Open the calendar and use **Share → Copy link**. This copies the permanent link, not the embed code.
2. Open the link in a private window and book a test slot, to confirm times appear.

What the link looks like depends on your HighLevel API Domain:

- **No branded domain:** the link is on HighLevel's LeadConnector domain. It looks like `https://api.leadconnectorhq.com/widget/booking/<calendar id>`. The app accepts any https link on `leadconnectorhq.com` or one of its subdomains.
- **Branded domain:** if you have set an API Domain in HighLevel, the link is on that domain, for example `https://book.prequire.ai/...`. In that case, also set `NEXT_PUBLIC_BOOKING_HOSTS` to that exact hostname (step 3).

The app accepts a link only if all of these hold:

- it uses https;
- it has no username, password or port;
- its host is `leadconnectorhq.com`, a subdomain of it, or a host listed exactly in `NEXT_PUBLIC_BOOKING_HOSTS`.

The path is not checked, because HighLevel documents the link as the domain plus the calendar slug, not as one fixed path.

How sure these formats are:

- That the link is the API Domain plus the slug, and that it is copied from Share or Copy link, is in HighLevel's help articles. [high]
- The exact `api.leadconnectorhq.com/widget/booking/<id>` form comes from a HighLevel community post, not from the help articles. [moderate, limited sources] That is why the app checks the host and not the path.
- `msgsndr.com` is not on the list, because no HighLevel documentation found shows booking links on it. If your copied link uses it, add its exact host to `NEXT_PUBLIC_BOOKING_HOSTS`.

## 3. Set the Vercel environment variables

In the Vercel project for the scanner (scan.prequire.ai), open **Settings → Environment Variables** and add:

| Name | Value | Environments |
|---|---|---|
| `NEXT_PUBLIC_BOOKING_URL` | The link copied in step 2 | Production (and Preview, if you want to test there first) |
| `NEXT_PUBLIC_BOOKING_HOSTS` | Only if you use a branded domain: its exact hostname, such as `book.prequire.ai`. Separate several hosts with commas. | Same as above |

`NEXT_PUBLIC_` values are compiled into the page when the site is built. **Setting or changing them takes effect only after a new deployment.** A Preview deploy lets you check the link before Production.

## 4. Check it

1. Run a scan on the deployed site.
2. Next to "Fix these gaps" in the score card, look for an outlined button reading **Book a 30-minute call with Prequire (opens in a new tab)**.
3. Activate it with the keyboard (Tab, then Enter). Your HighLevel booking page should open in a new tab.
4. If the button is missing, the variable is unset, the deployment predates it, or the URL failed validation: it is not https, or its host is not allowed.

## Rollback

- **To hide the link:** delete `NEXT_PUBLIC_BOOKING_URL`, or set it to an empty value, in Vercel and redeploy. The page then renders nothing in its place, and no code change is needed.
- **To remove the feature:** revert the commit on `feat/booking-link`. Nothing else depends on it.

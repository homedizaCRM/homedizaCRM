# HomedizaCRM

A multi-tenant CRM for real estate firms in India, starting with broker firms. Lakh and crore prices,
RERA numbers, GST, +91 phones and IST dates are built in. The design matches homediza.com.

Read [CLAUDE.md](./CLAUDE.md) (project rules) and [ARCHITECTURE.md](./ARCHITECTURE.md) before
changing anything.

## Status

| Milestone                          | Scope                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | State    |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| **M1 Foundation**                  | Auth (email + password; TOTP 2FA built, parked), firms, invites, roles and permissions, RLS, encryption, audit log, settings, app shell, `/design`, seed, CI                                                                                                                                                                                                                                                                                                                                                                                                      | **Done** |
| **M2 Leads**                       | Leads and contacts, pipeline stages, tags, notes, voice notes, documents, duplicates and merge, reassign, CSV/XLSX import, masked phones                                                                                                                                                                                                                                                                                                                                                                                                                          | **Done** |
| **M3 Capture**                     | Lead sources (website form and hosted enquiry page, Google Ads, Meta, portal emails, missed call, webhook), routing rules, first-response SLA                                                                                                                                                                                                                                                                                                                                                                                                                     | **Done** |
| **M4 Follow-ups**                  | Tasks, My day, site visits with pickups, click-to-call bridge and call outcomes, WhatsApp templates and delivery status, smart lists                                                                                                                                                                                                                                                                                                                                                                                                                              | **Done** |
| **M5 Inventory**                   | Developers, projects (RERA, map pin, amenities, brochures), towers, stacking plan, unit holds, price sheets with all-in cost, resale units, bulk upload                                                                                                                                                                                                                                                                                                                                                                                                           | **Done** |
| **M6 Matching**                    | Homes that fit each buyer with reasons, buyers who fit each home, expiring share pages, WhatsApp share                                                                                                                                                                                                                                                                                                                                                                                                                                                            | **Done** |
| **M7 Bookings**                    | Bookings from token to possession, buyer payment schedule and reminders, commission rules, GST brokerage invoices with PDF                                                                                                                                                                                                                                                                                                                                                                                                                                        | **Done** |
| **M8 Reports**                     | Custom fields on leads, contacts, projects, units and bookings; dashboard, report builder, saved reports; watermarked CSV exports                                                                                                                                                                                                                                                                                                                                                                                                                                 | **Done** |
| **M9 Privacy**                     | DPDP data requests (see, correct, delete) with data report and erasure; phone fixes: quick add, folded filters, next step first on a lead                                                                                                                                                                                                                                                                                                                                                                                                                         | **Done** |
| **M10 Billing**                    | ₹499 per user per month + GST, 14-day trial, 7 days' grace then read-only, GST invoices from Homediza, Razorpay-ready (test mode until keys), platform view                                                                                                                                                                                                                                                                                                                                                                                                       | **Done** |
| **Phase 1 gaps**                   | Tentative bookings, agreement/possession dates and home loan, payment receipts, 3-day nudges, "visit done, no feedback" list, visit WhatsApp templates, file fields                                                                                                                                                                                                                                                                                                                                                                                               | **Done** |
| **Lead quick actions**             | Call, WhatsApp and a quick panel on every row of the leads list: change stage, add follow-up, book a visit, add a note, log a call, recent history                                                                                                                                                                                                                                                                                                                                                                                                                | **Done** |
| **M11 Rentals**                    | Property owners, rental and resale listings, rent enquiries matched on monthly rent, leases (renew, end, reminders), Leases tab                                                                                                                                                                                                                                                                                                                                                                                                                                   | **Done** |
| **M12 Rental money**               | GST invoices for lease brokerage (owner and tenant side), Accounts can see owners and leases, monthly rent-due reminders, lease summary PDF                                                                                                                                                                                                                                                                                                                                                                                                                       | **Done** |
| **M13 Tower map**                  | Filter flats on the map, fit a lead (rings and scores), all towers side by side, select and share flats, book from a flat, hold time left, availability chart PDF                                                                                                                                                                                                                                                                                                                                                                                                 | **Done** |
| **M14 Failed messages**            | WhatsApp messages that fail alert the sender and lead owner with a plain reason; Today lists them with Retry; Retry repeats the consent checks                                                                                                                                                                                                                                                                                                                                                                                                                    | **Done** |
| **M15 Mandates**                   | Developer mandates per project: dates, exclusive or not, targets with progress bars, commission slabs that set the booking rate, a block of units, ending reminders                                                                                                                                                                                                                                                                                                                                                                                               | **Done** |
| **M16 Workflows**                  | "When this happens, do that" rules without code: new lead, stage change, site visit done or missed, booking made; tasks, WhatsApp templates (consent checked) and reminders after a wait                                                                                                                                                                                                                                                                                                                                                                          | **Done** |
| **M17 Workflow add-ons**           | Workflows that start when a lead goes quiet, a follow-up task runs late or a buyer instalment falls due; steps that hand the lead over or move its stage; **Test on a lead**                                                                                                                                                                                                                                                                                                                                                                                      | **Done** |
| **M18 Shared inventory**           | Share a project's live flat availability with a partner firm through a secret link; partners see free flats right now and ask for a hold, which you approve or decline                                                                                                                                                                                                                                                                                                                                                                                            | **Done** |
| **M19 Channel partners**           | Outside brokers register buyers and own them for a set time; a booking in that time creates their payout; partners get their own home with buyers and payouts; Accounts pays them                                                                                                                                                                                                                                                                                                                                                                                 | **Done** |
| **M20 Buyer portal**               | Each buyer who books gets a private page with their flat, payment schedule (paid and due), receipts and shared documents; they open it with a secret link and the last 4 mobile digits or an emailed code                                                                                                                                                                                                                                                                                                                                                         | **Done** |
| **M21 Payment reminders**          | Buyers get a WhatsApp or email reminder before each instalment falls due and while it is overdue, with the amount and their buyer page link; staff can send one by hand, pause a booking, and download a payment statement PDF                                                                                                                                                                                                                                                                                                                                    | **Done** |
| **M22 Brokerage collections**      | One Collections tab: what each developer or client owes, by age (not due, 1–30, 31–60, 61–90, 90+ days late); follow-up notes with promised dates and a reminder; brokerage not billed yet; TDS certificates awaited; statement of account PDF per developer; CSV export for your CA                                                                                                                                                                                                                                                                              | **Done** |
| **M23 Team targets**               | Monthly targets per person (site visits, bookings, booking value) with a leaderboard; agents see their month on Today; incentives worked out from confirmed bookings (a share of the brokerage plus an optional bonus), approved and marked paid by Accounts                                                                                                                                                                                                                                                                                                      | **Done** |
| **M24 Campaigns and ad ROI**       | Send a WhatsApp marketing template or an email to leads you pick by filters, only to people who agreed to marketing, with a live count; stop link in every email and STOP replies on WhatsApp; scheduled sends; delivery, read and visits or bookings that followed; ad spend per month and source with cost per lead, visit and booking and return on spend                                                                                                                                                                                                      | **Done** |
| **M25 Home loan desk**             | One loan file per booking: bank, stage from documents to paid out, amounts applied, sanctioned and paid out, rate, tenure and EMI, a document checklist, follow-up reminders, sanction-expiry warnings and the bank's referral fee; Bookings → Loans lists every file                                                                                                                                                                                                                                                                                             | **Done** |
| **M26 Cost sheets and quotes**     | Price any flat for a buyer from the project price list: basic price, floor rise, PLC, parking and club, discount, GST, stamp duty and registration (Gujarat, waived for women buyers) and the total; a numbered quote with a buyer link and PDF, sent on WhatsApp or email, view count, and Book this flat                                                                                                                                                                                                                                                        | **Done** |
| **M27 Lead scoring and hot list**  | Every open lead gets a 0–100 score (Hot, Warm, Cold) from its stage, call outcomes, site-visit feedback, cost sheets opened, re-enquiries, WhatsApp reads, a complete requirement and recency, with the reasons shown; "Call these first" and "went cold this week" on Today; sort and filter the leads list by score; a bell when a hot lead goes cold                                                                                                                                                                                                           | **Done** |
| **M28 Booking papers**             | From a booking, make the booking form and allotment letter as numbered PDFs from the firm's own wording (Settings → Buyer page), filled with the buyer, flat, value in words and payment schedule; send them to the buyer page, where the buyer accepts with a one-time code to their mobile or asks for changes                                                                                                                                                                                                                                                  | **Done** |
| **M29 WhatsApp inbox**             | One shared inbox for buyers' WhatsApp messages: each chat sits on its lead (new numbers become leads, with consent and routing), its owner is the lead's owner, free replies inside WhatsApp's 24-hour window and templates after it, unread counts, done and reopen                                                                                                                                                                                                                                                                                              | **Done** |
| **M30 Portal listing feed**        | Write portal listings (headline, description, photos, price shown or hidden) for owners' resale and rental homes, publish or pause them, and give each property portal a secret feed link (XML or JSON) that carries the published, available homes with photos and the firm's contact, never owner details or flat numbers                                                                                                                                                                                                                                       | **Done** |
| **M31 Site visit day**             | Agents tap On my way and Check in at the site from their phone (only the distance from the project is kept, never the location), finish with quick chips (liked, held back, next step) that make the follow-up task, and the buyer gets a one-time link to rate the visit; managers watch today's visits live                                                                                                                                                                                                                                                     | **Done** |
| **M32 Morning digest**             | Every morning at 7:30 each member gets a short email with their visits, follow-ups, new leads waiting, hot leads gone quiet and buyer payments due (managers also get the team's numbers from yesterday); the same summary sits on the Today page with an email preview and an on/off switch, and the firm can switch it off in Settings                                                                                                                                                                                                                          | **Done** |
| **M33 Calendar sync**              | Each member makes a private calendar link on the Visits page and adds it to Google Calendar, Outlook or their phone in one tap: their site visits (with a 30-minute reminder) and follow-ups appear there and follow every change; no phone numbers or addresses, buyer first names only if the member chooses; a new link stops the old one, and the firm can switch links off in Settings                                                                                                                                                                       | **Done** |
| **M34 Lead handover**              | On Team → Handover a manager moves someone's open leads, with their open follow-ups and upcoming site visits, to one person, evenly by current load, or by project, in one go; leave cover hands everything still with the cover back at 7 am on the return day (or at once with Bring back now); new owners get one notification and the lead timelines show the move                                                                                                                                                                                            | **Done** |
| **M35 Duplicate cleanup**          | Leads → Possible duplicates lists leads that look like the same buyer (same contact, same phone or email, or the same full name), checked every morning or with Check now; the two leads sit side by side with masked details and history, you pick which to keep and merge (notes, timeline, follow-ups, visits, calls, quotes, bookings, papers, leases, links and chats all move), or mark them "Not the same person" for good                                                                                                                                 | **Done** |
| **M36 Win-back lost leads**        | Lost stages ask why from a short list (over budget, not ready, loan, bought elsewhere, …); 90 days later (the firm picks 30–180) lost leads come back on Leads → Worth another try with units that fit them now and which are new since, unless the reason is one the firm skips; reopen (owner kept, call-back tomorrow), WhatsApp check-in (quiet for 30 days), snooze or drop; a tally of leads reopened and booked this financial year                                                                                                                        | **Done** |
| **M37 Price news**                 | Every price change and new unit is kept (unit form, price sheet, upload); Inventory → Price news lists projects with news in the last 30 days (prices down, prices up, new homes); per project, pick what to tell (or announce a price rise on a date), check the message line, and send a WhatsApp marketing template to the open buyers in your list who fit those homes, only with marketing and WhatsApp consent and never twice in 14 days; Today nudges until someone tells buyers; price history on each unit                                              | **Done** |
| **M38 Referral rewards**           | Any buyer gets a 6-letter code and a private link to send friends (copy or share on WhatsApp); a friend who fills the link's form becomes a new lead for the buyer's agent, with consent, and is tagged to the buyer (numbers the firm already knows earn nothing); staff can type a code on a lead; when a referred friend's booking is confirmed the firm's reward (money or a gift, set by the owner) is earned, a cancelled booking cancels it, and Accounts marks it paid; Leads → Referrals shows top referrers, friends and rewards                        | **Done** |
| **M39 Lead source quality**        | Reports → Lead sources: for leads that came in during the month, quarter, financial year or last 30 days, per source and campaign: how many were reached and called on time, the median time to the first call, visit and booking rates, what was lost and the main reason, and (owner and admins) ad spend per lead and per booking; plain findings at the top ("₹85,000 spent on Social media with no bookings"); a watermarked, audited CSV download                                                                                                           | **Done** |
| **M40 Owner dashboard**            | Overview (owner and admins): what needs attention (leads waiting for a first call, overdue follow-ups, visits without feedback, hot leads going quiet, failed WhatsApp messages, holds ending), this month so far against the same days last month and the targets, the open pipeline by stage, money coming in (buyer payments, brokerage to collect) and going out (partner payouts, referral rewards, incentives), and each salesperson's month; every line links to the place you act on it                                                                   | **Done** |
| **M41 Analytics look**             | The Overview style on Today (day numbers and your month in a dark band), Reports → Dashboard (headline band, trend tiles, hover month columns, won-inside-leads source bars, team brokerage bars), Team (team booking value against target, day of month) and each lead (a Lead pulse card: age, touches, last touch, touches per week)                                                                                                                                                                                                                           | **Done** |
| **M42 Possession and handover**    | Each booking gets a possession panel: the possession, offer and inspection dates, a 7-step handover checklist, a snag list (add, mark fixed, reopen) and a keys handover that moves the booking to Possession; Bookings → Possession lists flats due in 90 days or with open snags; the agent and buyer get reminders 30 and 7 days before; the buyer sees it all on their page, reports snags and accepts fixed ones                                                                                                                                             | **Done** |
| **M43 Pre-launch EOI**             | For a project before launch: open an EOI window (usual token, launch date), record a buyer's refundable token and wishes (BHK, tower, floor, budget) from their lead page with the next queue number and a printable acknowledgement; on launch day allot flats in queue order (best-matching free flats first, "out of turn" when needed), which books the flat with the token as the first payment; refund tokens of buyers who drop out                                                                                                                        | **Done** |
| **M44 Telecaller calling queue**   | **Calling** shows one buyer at a time from your own open leads: call-backs that are due, then new enquiries nobody has spoken to, then unanswered buyers to try again (after a gap, up to a few tries), then quiet buyers with no plan. Call, pick how it went, book a call-back in one tap, and the next buyer loads; skip for later or tomorrow. Your calls today on the side; managers see everyone's calls today and set the retry rules                                                                                                                      | **Done** |
| **M45 Construction progress**      | Each project has a **Construction** tab: stages in order for the whole project or one tower, a progress bar, and site updates with up to six photos. Link an installment on a booking to a stage and leave its date empty; when the stage is marked done it falls due after the firm's days (15 by default), the buyer's lead says "Demand raised", payment reminders take over and the booking offers a **Demand letter** PDF. Buyers see the stages and the updates you share on their page.                                                                    |
| **M46 Resale offers and deals**    | Agents record a buyer's **offer** on an owner's resale flat from the buyer's lead. The owner's side counters, accepts or declines it on the flat's page. An accepted offer becomes a **deal**: agreed price, token, agreement (banakhat) and registration, a seven-item title-papers checklist, and brokerage agreed from the seller and the buyer, each billed on its own GST invoice. The flat goes from available to blocked to sold; cancelling puts it back on the market. **Inventory → Resale deals** lists everything.                                    |
| **M47 Firm expenses and profit**   | A new **Profit** page shows what the firm earned and spent each month and financial year. Income is the brokerage invoiced (before GST), split into projects, rentals and resale. Costs are the expenses you record (rent, salaries, bills, travel, CA fees and more, each with up to three bills) plus ad spend, channel-partner payouts, agent incentives and referral rewards already in the CRM. It also shows profit by project, GST charged against GST paid, and a CSV of expenses for your CA. Regular costs carry over to the next month with one click. |
| **QA pass: speed and phone fixes** | Every page was checked as all 8 sample users and timed with a 30,000-lead firm. The **Calls** queue is now about 20 times faster for big firms (3.5 to 5 s down to 0.2 s). On phones, wide tables no longer make the page wobble sideways, long tab rows scroll to the open tab, tab names stay on one line, and card headings no longer squeeze next to their buttons. Every switch, tick box, filter chip, back link and name link in a list now has a touch area of at least 40 × 40 px, without looking any bigger.                                           |
| **Smaller first download**         | Pages ask the browser to download about 50 KB less (compressed) after sign-in: about 12 % less on Today, Leads and Inventory. Shared helpers moved out of the large lead file, and the form-checking library (zod) no longer reaches the browser at all; a test keeps it that way. The server still checks every form.                                                                                                                                                                                                                                            |
| **Fewer database trips**           | Busy pages now ask the database fewer things one after another. Counts that used to be asked one by one go in a single request (oneTrip), and independent parts of Overview, Calls and Leads load side by side on a second, read-only connection pool (withTenantRead), so a busy page can never wait on itself. Measured locally with live-like delays: Overview 182 → 144 ms, Today 138–163 → 107–135 ms, Leads 139 → 108 ms (Owner), a lead 146 → 124 ms. Firm separation is unchanged; a test proves the parallel reads cannot hang under load.               |

## Run it locally

You need Node 22, pnpm 10 and Docker (or a local Postgres 16).

```bash
pnpm install
```

```bash
cp .env.example .env
```

Fill the three secrets in `.env` with `openssl rand -base64 32`: `BETTER_AUTH_SECRET`,
`LOCAL_MASTER_KEY` and `BLIND_INDEX_SECRET`.

```bash
pnpm db:up
```

```bash
pnpm db:reset
```

```bash
pnpm dev
```

`pnpm db:reset` creates the three database roles, the database and the schema, then seeds a sample
firm. Open http://localhost:3000. Sign in with a sample user (`owner@sabarmati.example.com` and others in `scripts/seed-data.ts`) and the password `sabarmati-demo-2026`. Password-reset and invite emails print in the `pnpm dev` terminal (`EMAIL_PROVIDER=console`).
Run `pnpm worker` in another terminal for nightly jobs.

### Sample firm: Sabarmati Realty, Ahmedabad (fictional)

| Email                                 | Role            |
| ------------------------------------- | --------------- |
| owner@sabarmati.example.com           | Owner           |
| admin@sabarmati.example.com           | Admin           |
| manager@sabarmati.example.com         | Sales Manager   |
| agent@sabarmati.example.com, agent2@… | Sales Agent     |
| telecaller@sabarmati.example.com      | Telecaller      |
| accounts@sabarmati.example.com        | Accounts        |
| partner@sabarmati.example.com         | Channel Partner |

Two-step sign-in (TOTP 2FA) is **parked**: with `MFA_MODE=off` (the default) everyone signs in with
email and password only (ADR 0015). If you switch it on (`MFA_MODE=on`), Owner and Admin use the seed
TOTP key `JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP`, which is for local seed data only.
The firm has 2 teams, 3 developers and 6 projects in Motera, Koteshwar and Chandkheda.
It is on a paid plan (test mode) with one invoice from Homediza. **ops@homediza.example.com** is a
fictional Homediza staff login (no firm) that can open `/platform`.

## What to click (M1)

1. Sign in as the owner with email and password. You land on **Today**.
2. **Inventory** lists the six projects with RERA numbers and `₹1.83 – 2.64 Cr` style prices; open one.
3. **Ctrl K** searches projects.
4. **Settings → Members**: invite someone. The link is in the email in your terminal. Open it in
   another browser, sign in with that email and accept.
5. **Settings → Roles**: toggle a permission for a role; **Teams**: create a team.
6. **Settings → Security**: your devices with remote sign-out and the firm's idle timeout.
7. **Settings → Privacy**: publish a new privacy notice version and set retention.
8. **Settings → Audit log**: everything above, plus sign-ins, filterable.
9. Sign in as `agent@…`: Settings is not in the nav, and `/settings/roles` says you don't have access.
10. Sign up with a new email: create a firm and see an empty firm.
11. **More → Design system** (`/design`): every token and component.

## What to click (M2)

1. **Leads** as the owner: 11 sample leads. Switch between Open, Won, Lost and All, search by name or
   by phone number, and filter by stage, owner, source or tag.
2. Open **Rohan Bhatt**: sticky header with call and WhatsApp, tabs on the left, stage and owner on the
   right. Add a note in **Activity**, change the stage, and upload a PDF in **Documents** (or record a
   voice note). Open the file: the audit log shows `attachment.view`.
3. Search **Manish Agarwal**: two leads share a phone. Open one and press **Merge into this lead**.
4. **New lead** with the phone `70000 00102`: the form warns about the existing contact and lets you
   add the enquiry to it. Consent is required.
5. **Import** (on the Leads page): upload a CSV or Excel file, check the column mapping, press
   **Check rows** to see new, duplicate and invalid counts, then import.
6. Tick several leads in the list and **Reassign** them in one go.
7. **Settings → Pipeline**: rename, recolour, reorder, add or delete stages.
8. Sign in as `telecaller@…`: only their own leads, with phones shown as `70XXXXXX06`. As
   `partner@…`: only the leads they registered.

Files are stored on disk locally (`STORAGE_PROVIDER=disk`, `.data/files`). Use `s3` with MinIO
(`pnpm db:up`) or AWS; see ADR 0008. The live demo has no file storage yet, so Documents shows a
notice there.

## What to click (M3)

1. **Settings → Lead sources** as the owner: five sample sources. Each card shows its private web
   address, a 30-day count and a **Send test lead** button. Open the **Website enquiry form** card and
   open its **Enquiry page** in a new tab: fill it in as a buyer would. The lead appears within seconds.
2. **Leads → Waiting**: new leads that nobody has called yet, with an amber "Respond in 12 min" chip
   that turns rose when the first-response time passes. Calling, WhatsApp or a note by the owner stops
   the clock.
3. Open a lead that came in: **Activity** shows where it came from and which rule assigned it.
4. The bell in the top bar lists new assignments, missed response times and repeat enquiries.
5. **Settings → Routing**: working hours, first-response minutes, sticky owner, fallback owner, and
   rules (match by channel, source, project or locality; round robin or one person). Order
   matters: the first matching rule wins (move rules up or down).
6. **Add source → Portal email** gives a web address for an email-forwarding service (99acres,
   MagicBricks and Housing.com lead emails are read by our parsers). **Add source → Meta** needs the
   app secret and page token from Meta; see ADR 0009.
7. The inbound log at the bottom of Lead sources shows every raw arrival and lets you retry a failed one.

## What to click (M4)

1. Sign in as **agent@sabarmati.example.com** (Arjun Desai). **Today** shows My day: tasks due today
   and overdue, today's site visits with pickup times, and new leads waiting for a first call.
2. **Leads**: the **Follow-up** filter (Overdue task, Due today, No next step, Visit booked), the
   **No activity** filter and the rose "2 overdue" chips. Set filters, then **Save as list** to keep them
   as a one-click chip. Admins can share a list with the whole firm.
3. Open **Rohan Bhatt**. The right rail shows the **Next task**, **Site visits** and **Messages**.
   - **Add task**: pick a type, a due time (quick picks: in 1 hour, tomorrow 10 am, in 3 days) and who
     it is for. Tick the circle to mark it done.
   - **WhatsApp**: choose an approved template; values like the buyer's name fill in by themselves.
     The status moves from Queued to Sent, Delivered and Read. It needs WhatsApp consent on the lead.
   - **Call**: rings your own phone first, then the buyer, so the number never reaches the browser.
     Afterwards **Log call** records the outcome (interested, call back, no answer…) and can add a
     follow-up task. "No answer" does not stop the first-response clock.
   - **Book visit**: date, time, project, agent and an optional pickup (the pickup address is
     encrypted and shown only on **Show pickup address**, which is logged). After the visit, mark
     it done with the buyer's interest and a rating, or as a no-show.
4. **Visits**: every visit for today, the next 7 days or the last 30 days, filtered by agent.
5. **Settings → WhatsApp and calls** (owner): connect a WhatsApp Business number and an Exotel
   calling line, copy the status web addresses, and add message templates exactly as approved by
   Meta. Without them the demo runs in **Test mode**: nothing is really sent or dialled.
6. **Settings → Security → My mobile for calls**: the mobile that rings first on click-to-call.

## What to click (M5)

1. Sign in as the owner and open **Inventory**. The **Projects** tab lists every project with its
   price range and how many units are free. Use **Add project** to create one (RERA number, map
   link, amenities, possession date) and **Archived projects** to see old ones.
2. Open **Sabarmati Skyline**. The **Units** tab is the stacking plan: one row per floor, one tile per
   flat, coloured by status (green available, amber on hold, grey blocked, violet booked, rose sold).
   Switch towers with the **A / B** pills.
3. Click a green tile. The unit card shows the full price from the active price sheet: basic cost
   with floor rise, extra charges, agreement value, GST, stamp duty and the **all-in cost**.
   - **Hold** keeps a flat for 2, 24, 48 or 72 hours for a buyer. Holds end by themselves; agents can
     release their own holds, managers anyone's.
   - **Mark as** moves a unit to blocked, booked or sold. **Edit unit** and **Delete unit** are for
     managers.
4. **Upload units**: download the template, fill one row per flat (tower, unit, floor, BHK, carpet,
   price, status) and upload a CSV or Excel file. **Check file** shows new and updated units and any
   row errors before anything is saved. Uploading again updates prices and statuses.
5. **Price sheet** tab: base rate per sq ft, floor rise, PLC, parking, club, GST and stamp duty.
   **Reprice units** applies it to every unsold unit.
6. **Brochures and photos** tab: upload a PDF brochure or photos (up to 4 MB each). The first photo
   becomes the project cover.
7. **Inventory → Units**: every unit across projects with filters. **Add resale unit** records a flat an
   owner is selling (society, locality, asking price); try the resale filter to find **B-402 Shivalik
   Greens**.
8. **Inventory → Developers**: the developers you work with and their GSTIN.
9. Sign in as **agent@sabarmati.example.com**: agents can hold and release units but cannot edit
   projects, towers or prices.

## What to click (M6)

1. Sign in as **agent@sabarmati.example.com** and open **Manish Agarwal** → **Matches**. Each home has
   a fit score (0–100) and plain reasons: green for what fits (in budget, 3 BHK as asked), amber for
   near (a little over budget), rose for what doesn't (outside their localities). Only available homes
   show; held, booked and sold ones are left out. A lead with no budget, BHK or locality asks you to
   add them first.
2. Tick two or three homes and press **Share**. Pick how long the link works (1 to 30 days), add a
   short note, then **Create link**. Copy it or press **Open WhatsApp** to pick the chat yourself.
   If the buyer agreed to WhatsApp messages, you can instead send it straight from the firm's number
   with the **Homes picked for you** template.
3. Open the link in a private window: a Homediza-style page with photos, price, all-in cost,
   possession, amenities, RERA number and a map link. It never shows the buyer's name or number.
4. Back on the lead, **Shared links** shows how many times the buyer opened it. **Stop link** takes the
   page down at once; links also stop on their own when they expire.
5. **Inventory** → a project → click a green flat → **Matching buyers**: the open leads you can see
   that fit this home, best first.
6. **Rohan Bhatt** already has a sample shared link.

## What to click (M7)

1. Sign in as **owner@sabarmati.example.com** and open **Bookings**. The cards show this financial
   year's bookings, brokerage earned, invoices still unpaid and buyer payments that are overdue.
2. Open **Kiran Chauhan**: a 3 BHK in Sabarmati Skyline. The steps at the top (Booked → Agreement →
   Loan → Registered → Possession) move with one click; Registered marks the flat sold.
3. **Buyer payment schedule** lists what the buyer owes the developer and when. **Mark received**
   records a receipt (part payments add up). The booking owner gets a bell reminder the day before
   each payment is due.
4. **Brokerage** shows the rate (from the commission rule), what is invoiced and what is left. Half is
   already billed as invoice **SR/2026-27/0001**. Press **Raise invoice** for the rest: edit the lines,
   pick the GST rate and place of supply (same state = CGST + SGST, other state = IGST), then
   **Issue invoice**. Issued invoices get the next number of the financial year and can't be edited.
5. **Download PDF** gives a GST tax invoice with your firm's GSTIN, the developer's details, SAC
   997222 and the amount in words. **Record payment** takes TDS into account.
6. **Bookings → Commission rules**: the agreed rate per developer or per project, with the date it
   starts. A project rule beats the developer rule.
7. To record a sale, open an open lead and press **Record booking** on the right, or **Record
   booking** on the Bookings page. Pick the unit, enter the agreement value and the token received.
   The unit is marked booked and the lead moves to Won.
8. **Settings → Firm**: set your GSTIN and invoice prefix (1 to 3 letters).
9. Sign in as **agent@sabarmati.example.com**: agents see only bookings they own and can't change
   them. **accounts@** can raise and issue invoices.

## What to click (M8)

1. Sign in as **manager@sabarmati.example.com** and open **Reports**. The **Dashboard** shows new
   leads, first replies on time, site visits, bookings and brokerage for the period you pick (this
   month, this quarter, this financial year or the last 30 days). Below: brokerage by month, the open
   pipeline, where leads come from, and the team table.
2. **Report builder**: choose what to report on (leads, bookings, site visits, tasks), how to group it
   (stage, source, owner, month, project, or one of your own pick-list fields such as **Preferred
   floor**) and what to show (count, agreement value or brokerage). Press **Run report**.
3. **Save report** keeps it for you; owners and admins can share it with the whole firm. Find it
   under **Saved reports** (the sample **Leads by source this year** is shared).
4. **Export CSV** downloads the report. The file says who exported it and when (IST), and every
   export is written to the audit log. Exports are limited per hour.
5. **Leads → Export** downloads the leads in the current view (up to 5,000). Phones stay masked for
   people who may not see full numbers; emails, PAN and Aadhaar are never exported.
6. Sign in as the owner and open **Settings → Custom fields**. Add fields to leads, contacts,
   projects, units or bookings: text, number, date, pick one, pick many, or yes/no. Reorder, rename
   or archive them. Text fields refuse phone numbers, emails, PAN and Aadhaar.
7. Open any lead: **More details** shows your fields (try **Edit**). Projects show them under
   **Details**, units on the **Matching buyers** page, and bookings in the right column.
8. Reports are scoped like everything else: an agent with report access sees only their own leads.

## What to click (M9)

1. Sign in as **owner@sabarmati.example.com** and open **Settings → Privacy**. **Data requests**
   lists what buyers asked for under the DPDP Act, with a due date 30 days after it arrived. The
   sample: Sneha Kapadia asked to see her data.
2. Press **Download data report** on her request: a file with everything the firm holds about her
   (name, numbers, enquiries, consents, visits). The download is written to the audit log.
3. Open any lead and press **Privacy request** (under the person's details). Record a **Delete my
   data** request. Back in **Settings → Privacy**, press **Erase…**, type `ERASE` and confirm. The
   person's name becomes "Erased contact", their numbers, notes, files and timeline are removed, and
   leads without a booking disappear. Bookings and invoices stay for tax records.
4. **Record a request** without a lead: find the person by mobile number or email. What you type is
   never stored.
5. On a phone (or a narrow browser window), open **Leads**: the stage, owner and source filters sit
   behind **Filters**. **Quick add** saves a lead with just a name, mobile and source.
6. Open a lead on a phone: the next task, stage and owner now come right under the name, before the
   tabs.
7. **Design system** no longer shows in **More** on the demo; it stays for local development.

## What to click (M10)

1. Sign in as **owner@sabarmati.example.com** (or **accounts@…**) and open **Settings → Billing**.
   The plan card shows **Paid**, the renewal date, users × ₹499 and the monthly total with GST.
   Below it: who invoices are made out to (from **Settings → Firm**) and the invoices.
2. Press **PDF** on `HDZ/2026-27/0001`: Homediza's GST tax invoice to the firm (SAC 997331, CGST +
   SGST inside Gujarat, IGST for other states). The download is written to the audit log.
3. Sign out and **sign up** a new account, then create a firm. In **Settings → Billing** it is on a
   **Free trial** with 14 days left. Press **Pay now (starts after trial)**: in test mode no money
   moves, the plan turns **Paid** and the first invoice appears.
4. What happens when a firm does not pay: from 5 days before the end, owners and accounts see a
   reminder strip at the top and get an email; after the trial or paid month there are **7 days of
   grace**; then the CRM is **read-only**: everyone can still look and export, but saving shows
   "Your plan is read-only". Paying switches everything back on at once. Data is never deleted.
   Privacy requests from buyers still work in read-only.
5. **Cancel plan** (type `CANCEL`) stops renewal; the firm keeps full use until the paid month ends.
6. Sign in as **ops@homediza.example.com** and open **/platform**: every firm, its plan, users, key
   date and monthly value, with **Extend trial 7 days** and **Make free**. Each change is written
   to that firm's own audit log with your name. Anyone else gets "Page not found".
7. Make a real person Homediza staff (after they have signed up on the site): on GitHub,
   **Actions → Set up demo database → Run workflow**, type their email in **Optional: email of an
   account already signed up…**, and run it. Locally: `pnpm platform:admin their@email`. Both run
   as the database owner, never from the app.
8. **Online payment (Razorpay)** is ready but off. When you have keys, add on Vercel:
   `BILLING_PROVIDER=razorpay`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
   `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PLAN_ID` (a ₹499 monthly plan), and in Razorpay point the
   webhook at `https://<your-domain>/api/billing/razorpay`. Also set Homediza's own
   `PLATFORM_LEGAL_NAME`, `PLATFORM_GSTIN`, `PLATFORM_STATE_CODE` and `PLATFORM_ADDRESS` so invoices
   carry them. See [ADR 0017](./docs/decisions/0017-billing.md).

## What to click (Phase 1 gaps)

1. Sign in as **owner@sabarmati.example.com**, open **Bookings** and filter **Tentative**. Open
   **Priya Soni**: the token is taken but the deal isn't final. The flat is **held** for her (not
   booked), she is not counted in booking totals yet, and the lead is still open.
2. On the token line press **Add receipt** and pick a PDF or photo of the cheque. It opens through
   a 60-second private link; every view is in the audit log. Up to 5 receipts per payment.
3. Under **More details**, **Allotment letter** is a field of the new type **File**: press
   **Upload file**. Add your own file fields in **Settings → Custom fields** (type
   **File (PDF or photo)**) on leads, contacts, projects, units or bookings.
4. Press **Confirmed** in the progress bar: the flat becomes **booked** and the lead is won.
   **Agreement done** fills the agreement date with today if it was empty. **Edit** now has
   agreement date, possession date and the home loan (bank, amount, applied / sanctioned /
   disbursed).
5. The bell gets a daily reminder for a **tentative booking older than 3 days** (to its owner) and
   for a **site visit 3+ days past with no outcome** (to the visiting agent).
6. **Leads → Visit done, no feedback** (a shared smart list): Manish Agarwal's visit was marked done
   without notes. Any list can use this filter under **Follow-up**.
7. **Settings → WhatsApp and calls** has two new templates: **Site visit reminder** and **Thanks for
   visiting** (submit them for approval in WhatsApp Manager before live use).

## What to click (lead quick actions)

1. Open **Leads**. Every row (every card on a phone) now ends with three buttons: **phone**,
   **WhatsApp** (green) and **⋯ quick actions**.
2. **Phone** dials straight away when you may see the number. If numbers are hidden for your role,
   it opens the panel, which calls through the firm's line.
3. **WhatsApp** opens the panel with the template picker ready (when the buyer has agreed to
   WhatsApp messages; otherwise the panel says so).
4. **⋯** opens the quick panel without leaving the list: call and **Log call**, **WhatsApp**,
   **Change stage** (asks why when you pick Lost), **Add follow-up**, **Book site visit**, a **Quick
   note**, the next follow-ups and the **recent history** (last 15 entries). **Open full lead** goes
   to the lead page for everything else.
5. The panel shows only leads you can already see, and every change in it is in the audit log, the
   same as on the lead page.

## What to click (M11 rentals and owners)

1. Open **Inventory → Owners**. The sample firm has two owners: **Hemant Vyas** and **Sunita Mehta**.
   **Add owner** records a landlord or seller (phone or email, and their consent).
2. Open **Hemant Vyas**. His flat **B-604** is **Rented** and shows "Let to Arjun Nair until …" with
   an amber **Ends in … days** chip. **Renew** suggests the next term with a 5 % higher rent;
   **End lease** puts the home back on the market.
3. Open **Sunita Mehta** and press **Record a lease** on **Orchid Heights A-1102**. Pick the tenant
   (people looking to rent come first), check rent, deposit, months (11 is usual), lock-in, notice
   and brokerage from each side, then **Record lease**. The home turns **Rented** and the tenant's
   lead turns **Won**.
4. Open **Inventory → Leases**: active leases, those ending in 60 days, monthly rent let and lease
   brokerage this financial year. **Past** lists renewed and ended leases.
5. Open the lead **Kavya Trivedi** (looking to rent, ₹25,000 – 40,000 / month). **Matches** shows
   rental homes ranked on monthly rent and move-in date; buyers never see rentals. Share a few, and
   the share page shows rent, deposit and furnishing.
6. Agents get a bell notification 60 days before a lease ends, and again if its term runs out with
   nobody renewing or ending it.
7. Owners are visible firm-wide to roles with **See property owners**; a tenant's name on a lease shows only
   to people who can see that tenant's lead. Every change is in the audit log, and leases are part
   of data requests and the retention sweep.

## What to click (M12 rental money)

1. Sign in as **accounts@sabarmati.example.com** (Accounts) and open **Inventory → Leases**. Accounts
   can now see owners and leases. A tenant's name shows only to people who can see that tenant's lead.
2. On the **B-604** row press **Bill owner** (or **Bill tenant**). A draft GST invoice opens, made out
   to that side for the brokerage agreed on the lease: CGST + SGST at 18 %, with the home, term and
   rent in the description. Check it and **Issue** it. You cannot bill more than was agreed; once a
   side is fully billed the row shows **Brokerage billed**.
3. **Lease summary** downloads a one-page PDF (owner, term, rent, deposit, brokerage) to print or send
   on WhatsApp. It is a summary of what the firm recorded, **not** the legal agreement: the signed
   leave and licence agreement remains the legal document.
4. Open the owner **Hemant Vyas**. The lease shows **Rent reminder on the 20th**; press it to turn the
   reminder off or on. With it on, the agent who closed the lease gets a bell notification each
   month on that day to remind the tenant. New leases have a **Monthly rent reminder** box and a
   rent day (1–28).
5. Every invoice, reminder change and PDF download is in the audit log.

## What to click (M13 tower map)

1. Sign in as the manager and open **Inventory → Sabarmati Skyline**. The **Units** tab is the tower
   map: one row per floor, each flat coloured by status (green available, amber on hold, violet
   booked, rose sold). A held flat shows how long the hold has left.
2. Press **All towers** to see towers A and B side by side.
3. Use the filters: **3 BHK**, **4 BHK**, facing, budget and **Available only**. Flats that do not
   fit fade out but stay in place, so you still see the building.
4. Press **Fit a lead**, type **Rohan** and pick **Rohan Bhatt**. Flats that suit his budget, BHK and
   timeline get a green ring and a score (for example 98%); the rest fade out. You can only pick
   leads you can already see.
5. Press **Select flats**, tap two available flats, then **Share with Rohan Bhatt**. You get the
   same share link as on the lead's Matches tab, to copy or open in WhatsApp.
6. Tap any available flat and press **Book this flat**. The booking form opens with that flat and
   its price filled in.
7. **Availability PDF** downloads a one-page chart of the tower (every flat with BHK, price and
   status) to print or send. It shows who downloaded it and when, and each download is in the audit
   log. The map refreshes itself every 30 seconds, so holds and bookings by colleagues appear.

## What to click (M14 failed-message alerts)

1. Sign in as the agent (**agent@sabarmati.example.com**). On **Today**, the red card **1 message
   didn't go** shows that the welcome message to **Rohan Bhatt** did not reach him, and why: "This
   number isn't on WhatsApp, or the phone is off. Call them instead."
2. Open **Rohan Bhatt**. In the **Messages** box on the right, the failed message shows the same
   reason and a **Retry** button.
3. Press **Retry** (on Today or on the lead). The message is sent again and leaves the list. Retry
   checks again that the buyer still has a mobile number and still agrees to WhatsApp messages; if
   they withdrew consent, it refuses.
4. From now on, when a message fails for good (after the automatic retries), the agent who sent it
   and the lead's owner get a bell notification with the reason. Managers see their team's failed
   messages on Today; agents see their own. Every retry is in the audit log.

## What to click (M15 developer mandates)

1. Sign in as the admin (**admin@sabarmati.example.com**) and open **Inventory → Mandates**. The
   exclusive **Sabarmati Skyline** mandate from Riverfront Developers shows units and sales value
   against target as bars, the rate the next sale earns, and an amber **Ends in 24 days** chip.
2. Open it. **Progress** shows units sold, sales value and brokerage earned in the mandate period;
   **Sales counted** lists each booking (no buyer names) with its rate; **Units in the block** shows
   the flats the developer set aside.
3. **Choose units** to change the block (only this project's new-sale flats; a flat in another
   mandate's block is refused). **Edit** changes dates, targets and commission slabs, e.g. 2.5 % for
   units 1–5, 3 % from unit 6.
4. **Add mandate** on the Mandates tab for another project. Two mandates for the same project cannot
   overlap in dates.
5. New bookings in a project with a running mandate get the slab rate for the next unit sold as the
   default commission (you can still type a different rate). The project page shows a violet
   **Exclusive mandate with … till …** chip.
6. 30 days before a mandate ends, and again after its last day, Owner and Admin (and whoever added
   it) get a bell reminder. Sales Managers and Accounts can see mandates; agents cannot. Every change
   is in the audit log.

## What to click (M16 workflows)

1. Sign in as the admin (**admin@sabarmati.example.com**) and open **Settings → Workflows**. Four
   ready-made workflows sit at the top; below them are your own. **Call new leads fast** is on.
2. Add a lead (**Leads → Quick add**). Within a few seconds the lead has a task **Call the new lead**
   for its owner, and a day later the owner gets a bell reminder to check it was done.
3. Open **Call new leads fast** to see its steps and **Recent runs**: which lead, when it started,
   how many steps are done, and whether it is waiting, finished or stopped (and why).
4. Press **Use this** on **Missed site visit** (or **New workflow**), change anything, and save. New
   workflows start **off**; switch them on with the switch. Switching one off stops runs that are
   waiting.
5. A WhatsApp step is only sent to buyers who agreed to WhatsApp messages; otherwise the run notes
   "No WhatsApp consent" and goes on. Workflow messages do not count as the agent's first response.
   If the lead is won or lost before a step is due, the run stops (you can turn that off for steps
   that should continue, such as after a booking).
6. Only Owner and Admin can see and change workflows. Every change, switch on or off, and every task
   or message a workflow creates is in the audit log. Leads added by spreadsheet import do not start
   workflows, so a big import cannot flood your team.

Also fixed: the **Received** column of **Bookings → Invoices** always showed ₹0; it now shows the
payments and TDS recorded against each invoice.

## What to click (M17 workflow add-ons)

1. Sign in as the admin and open **Settings → Workflows**. Three new ready-made workflows sit with
   the others: **Lead gone quiet**, **Overdue follow-up** and **Instalment due soon**.
2. Press **Use this** on **Overdue follow-up**. The box **Overdue by (hours)** says how late a task
   must be. Add a step, pick **Hand the lead to** and a team member, or **Move the lead to a stage**.
   Save.
3. On the workflow's page press **Test on a lead**, search a lead by name and press **Run the steps
   now**. Every step runs at once, without the waits, even while the workflow is off, and you see
   what happened step by step. The steps are real (tasks, messages, hand-overs), so test on a sample
   lead. The run shows in **Recent runs** with a violet **Test** chip.
4. Switch the workflow on. It looks every 5 minutes (and when someone opens the bell). Each overdue
   task, each unpaid instalment and each quiet spell starts it once. Only cases that happen after
   you switch it on count, so turning a rule on never floods the team or buyers with old ones.
5. Runs stop by themselves when the task is done, the instalment is paid, or someone calls, writes
   a note or the buyer messages a quiet lead (**Recent runs** says why).
6. A hand-over or stage move by a workflow is in the lead's timeline and the audit log, and never
   starts other workflows, so two rules cannot feed each other.

## What to click (M18 shared live inventory)

**Share your flats with another firm** (Owner and Admin):

1. Open **Inventory**, pick a project and open its **Partners** tab.
2. Press **New live link**, type the partner firm's name, choose how long the link works and
   whether it shows prices and takes hold requests. Copy the link and send it to the partner.
3. Anyone with the link sees which flats are available, on hold, booked or not offered, live (the
   page updates every 30 seconds). They never see who holds a flat, notes or your other projects.
   **Show only available flats** shortens the list on a phone.
4. When a partner asks to hold a flat, the bell rings and the request waits on the **Partners**
   tab (an amber dot on the tab). **Hold for 48 hours** holds the flat for them; **Decline** asks
   for a short reason. Every step is in the audit log.
5. Change **Show prices** or **Take hold requests** at any time, or press **Switch off** to stop a
   link at once. The page then says "This link doesn't work".

**Use a link another firm sent you** (Owner, Admin, Sales manager and Sales agent):

1. Open **Inventory → Partner inventory**, press **Add a partner link** and paste it.
2. Open it to see that firm's flats live. Press a free flat to **ask to hold** it, with how long
   and a note. Your requests and their answers are listed under the flats.
3. Outside channel partners never see partner inventory.

**Try both sides.** A freshly seeded copy has a second sample firm, **Shreeji Developers**
(`owner@shreeji.example.com`, same sample password), that already shares **Shreeji Skyview** with
Sabarmati Realty, plus a waiting request from Navrangpura Homes on Sabarmati Skyline. The live demo
was updated without re-seeding, so there: sign up a second firm with another email, make a link
from one firm and add it in the other.

## What to click (M47 firm expenses and profit)

Sign in as the owner (`owner@sabarmati.example.com`) or as accounts (`accounts@sabarmati.example.com`).

1. Click **Profit** in the sidebar (on a phone: **More → Profit**). The dark band shows the firm's profit for this financial year so far, with brokerage earned, costs, money received and the same months last year.
2. **Income and costs by month** shows two bars a month: solid for income, outlined for costs. Point at a month to see its profit. **Show the figures** opens the same numbers as a table.
3. **Where the money went** lists every cost, largest first. Ones marked "From the CRM" (ad spend, partner payouts, incentives, referral rewards) come in by themselves. **Profit by project** and **GST** are below.
4. Click **Expenses**. This month has only one small bill. Click **Add regular costs (3)** to copy last month's salaries, rent and internet into this month, on the same days (or today, if that day hasn't come yet).
5. Click **Add expense**: pick the day, the category, the amount paid (with GST) and the GST in it, who you paid and how. Tag it to a project if it was for one (e.g. brochures for a site). Switch on **This is a regular monthly cost** for rent-like costs.
6. On the expense row, **Add bill** attaches a PDF or photo of the bill (up to three). Click **Bill 1** to open it.
7. Use the arrows next to the month to look at earlier months. Back on **Profit**, **Export for CA** downloads the year's expenses with the GST column, watermarked with your name.

Sales agents, telecallers and managers don't see this page. Give someone **See the firm's profit** or **Record firm expenses** in **Settings → Roles** if they need it.

## What to click (M46 resale offers and deals)

Sign in as the owner (`owner@sabarmati.example.com`).

1. **Inventory → Resale deals.** One deal is running (Satyam Skyline D-503, agreement signed) and two buyers have offered on Shivalik Greens B-402; the owner has countered one at ₹75 L.
2. Click **B-402** under **Offers waiting**. On the flat's page, the **Offers** card shows each offer, how far it is below the asking price, and **Decline**, **Counter** and **Accept**. Buyers of leads you can't see show as "Another agent's buyer".
3. Click **Accept** on the open offer, then **Start deal**. Fill in the token (e.g. 1.5 L) and save. Brokerage from each side starts at 1% of the price; change it if you agreed something else. The other buyer's offer is declined, the flat is blocked and the buyer's lead is marked won.
4. On the deal page, tick the **Title papers** as you check them (Index II, share certificate, society NOC and so on).
5. Click **Agreement signed**, then **Sale registered**, picking the day each happened. After registration the flat is marked sold.
6. Under **Brokerage**, click **Create invoice** for the seller's side, then for the buyer's side. Each opens a draft GST invoice; issue it as usual. Brokerage still to bill also shows in **Bookings → Collections**.
7. To make an offer: open a buyer's lead, click **Make offer** on the **Resale offers** card, pick the flat and type the amount (e.g. "73 L"). If the owner counters, **Take counter** on the same card accepts it for the buyer. **Withdraw** pulls an offer back.

A deal fell through? **Cancel deal** with a reason puts the flat back on the market. Invoices already raised stay as they are.

## What to click (M45 construction progress)

Sign in as the owner (`owner@sabarmati.example.com`).

1. **Inventory → Visat Heights → Construction.** Five of eight stages are done. **Slab 12** says "2 installments · ₹17 L demanded"; **Brickwork** says "2 installments · ₹12 L waiting".
2. Click **Mark done** on Brickwork, keep today's date and confirm. It tells you both installments are now due, 15 days from today. Change **Days to pay after a stage** if your firm gives more or less time.
3. Click **Post update**, give it a title (e.g. "Brickwork done on all floors"), pick the stage and save. Use **Add photo** on the card to add site photos (JPG, PNG or WEBP). Switch off **Show on buyers' pages** for notes only your team should see.
4. **Bookings → Nisha Rao.** In the payment schedule, "On brickwork" now says "Demanded: Brickwork done" with a due date. Click **Demand letter** for the PDF to send her.
5. To link a new installment to a stage: **Add payment**, pick a stage under **Due when this stage is done** and leave the date empty.
6. Open her lead → **Activity**: "Demand raised: On brickwork (₹6 L) due …".
7. Make a buyer link on the booking and open it: the buyer sees the progress bar, the stages and the updates you shared (not the staff-only ones), and "Due when Brickwork is done" next to waiting installments.

Marked a stage done by mistake? Click **Not done**: installments it made due go back to waiting, unless money has already come in.

## What to click (M44 telecaller calling queue)

1. Sign in as the telecaller (**telecaller@sabarmati.example.com**) and click **Calling** in the sidebar (on a phone: **More → Calling**).
2. The first buyer is **Bhavesh Modi**, whose call-back is due. You see why they are here, their budget and wishes, recent history and a masked mobile number. With the firm's calling line set up, **Call now** rings your phone first and then the buyer.
3. Pick how it went. For **Call back later**, choose **In 1 hour**, **This evening, 6 pm**, **Tomorrow, 11 am** or your own time, then **Save and next**. The next buyer loads straight away.
4. **Skip: Later today / Tomorrow** sets a buyer aside; **Bring them back** on the right undoes it. **My calls today** counts calls, people you spoke to, interested buyers and talk time.
5. Sign in as the owner or a manager, open **Calling → Team today** to see everyone's calls today, and change the **Queue rules** (minutes before trying again, tries before giving up, days before a quiet buyer comes back). **/design** has a section "Telecaller calling queue (M44)".

## What to click (M43 pre-launch EOI)

1. **Inventory → Riverfront Residency** (a pre-launch project) → **EOIs** tab. The EOI window is open with a usual token of ₹2 L and a launch date. Below it: waiting, token held, booked and refunded, and the queue #001 to #004 (one refunded).
2. Open a buyer's lead (for example **Rohan Bhatt**). The right side has **Pre-launch EOIs** → **Add EOI**. The token is filled in; pick BHK, tower, floor and budget, and save. The buyer gets the next queue number, and **Acknowledgement** downloads a one-page PDF for them.
3. Back on the EOIs tab, click **Allot flat** on any waiting buyer. Free flats come best match first ("4 of 4 match"). If earlier buyers are still waiting, tick **Allot out of turn**. **Book this flat** makes the booking, with the token as its first payment, and the row shows "Booked".
4. **Refund** marks a token returned (leave the amount blank for the full token).
5. Agents can take EOIs on their own leads; allotting and refunds need booking access (owner, admin, sales manager, accounts). **/design** has a section "Pre-launch EOIs (M43)".

## What to click (M42 possession and handover)

1. **Bookings → Possession**: four numbers on top (due in 90 days, due this week, open snags, handed over this month) and the list of flats. Kiran Chauhan's flat is 25 days away with 2 open snags; Meera Kapadia's is 75 days away.
2. Click **Kiran Chauhan**. The **Possession and handover** panel shows the dates, the checklist (tap a step to tick it with today's date) and the snag list. Add a snag, then **Mark fixed** or **Reopen** it. **Edit dates** changes the possession date (reminders start again for the new date).
3. On the same page, copy the **Buyer link** and open it in a private window (last 4 digits **0108**). The buyer sees **Your possession**: the date, the steps and the snags (no staff names or notes). Report something to fix, then tap **Looks good** on a fixed snag.
4. Back on the booking, refresh: the buyer's snag says "From the buyer" and the agent got a bell notification. Click **Hand over keys**, enter the date and number of keys, and confirm. The booking moves to Possession and the lead's Activity says "Keys handed over". **Undo** is there for mistakes.
5. Reminders run every morning: 30 and 7 days before the date the agent gets a bell notification and the buyer an email (only with their servicing consent).
6. **/design** has a section "Possession and handover (M42)".

## What to click (M41 analytics look across the app)

1. **Today**: your four numbers for the day (due, overdue, visits, new leads) now sit in the dark band under the greeting. Sales staff with a target see their month's progress on the right of the same band.
2. **Reports → Dashboard**: a dark band with the period's brokerage and its 12-month trend, tiles with trend lines, **Brokerage by month** (hover a column for bookings, value and new leads), sources with won leads shown inside each bar, and the team table with a brokerage bar per person.
3. **Team → Targets**: the dark band shows the team's booking value, how far it is towards the team target, which day of the month it is, and progress bars for visits, bookings and value.
4. **Any lead**: the right rail has a **Lead pulse** card with the lead's age, how many times the team has been in touch, the last touch (in rose after a week) and touches per week for 8 weeks (hover or use the arrow keys).
5. **/design** has a section "Analytics look across the app (M41)".

## What to click (M40 owner dashboard)

1. Sign in as the owner. **Overview** is the second item in the sidebar (on a phone, under **More**).
2. The dark band at the top shows this month's booking value and brokerage, its 12-month trend, the open pipeline, money to collect and money owed out.
3. **Needs attention** lists what to chase today, for example "6 new leads still waiting for a first call". Tap a line to open that list of leads.
4. **This month so far** compares new leads, visits, bookings, booking value and brokerage with the same days last month ("Up from 1"), and shows progress against the month's targets from **Team**.
5. **Lead flow** draws this month's running total of new leads against last month (hover for any day). **Conversion** shows how the last 90 days' leads moved from reached to visited to booked. **Bookings by month** shows 12 months of booking value (hover a column for bookings and brokerage), and **Where leads come from** ranks sources with their bookings. **Pipeline** shows open leads by stage with the buyers' budgets, hot leads, leads with no owner and homes on hold.
6. **Money coming in** shows buyer payments overdue and due this week, and brokerage to collect, with a bar showing how old the unpaid brokerage is. **Money going out** shows partner payouts, referral rewards and incentives waiting. Tap a row to go where you pay or chase it.
7. **Team this month** shows each salesperson's open leads, new leads, leads waiting for a first call, overdue follow-ups, visits and bookings.
8. Sign in as an agent: there is no Overview. Managers see their team on **Team** and **Today** instead.

## What to click (M39 lead source quality)

1. Sign in as the owner. **Reports → Lead sources**, then **This financial year**.
2. The tiles show leads, how many were reached, bookings and ad spend per booking. **What stands out** lists plain findings, for example money spent on a source with no bookings, a source whose leads wait too long for a first call, or one where many numbers couldn't be reached.
3. The two bar charts compare **Booking %** and **First call (median)** by source. The table below breaks each source into its campaigns (for example 99acres and MagicBricks under Property portal), with the main reason leads were lost.
4. Switch the period (**This month**, **This quarter**, **Last 30 days**). Ad spend comes from **Campaigns → Ad spend**.
5. **Download CSV** gives the same table, with your name and the time on it (recorded in the audit log).
6. A manager sees their team's leads; ad spend columns show only to people who see all leads. Agents can't open Reports unless the owner allows it in **Settings → Roles**.

## What to click (M38 referral rewards)

1. Sign in as the owner. **Leads → Referrals** shows **Kiran Chauhan** with 3 friends referred and 2 booked. **Rewards** lists Meera Kapadia's reward as **To pay** and Nisha Rao's as **Paid**.
2. Click **Kiran Chauhan**. On the right, **Refer a friend** shows Kiran's code, the private link, **Copy link** and **Share on WhatsApp**. On any other buyer, **Make referral link** creates theirs.
3. Open the link in a private window (no sign-in). It says "Kiran thinks you'll love a home with Sabarmati Realty". Fill in a name and a new mobile number, tick the first box, **Send**.
4. Back in **Leads → Referrals**, the friend is under **Recent friends**, as a new lead for Kiran's agent. Their lead says **Referred by Kiran Chauhan**.
5. On a lead that came in another way, type a buyer's code under **Referral code** and **Add** to tie it to them. **Remove referrer** undoes a mistake (not once a reward is recorded).
6. Book a home for a referred friend: the reward appears as **To pay**. Cancelling the booking cancels an unpaid reward.
7. Sign in as **Accounts** (accounts@). **Bookings → Referral rewards**, **Mark paid**, pick the day and add a reference.
8. The owner can change the reward (₹25,000 by default, or a gift such as a gold coin) or switch referrals off in **The reward** box on Leads → Referrals.

## What to click (M37 price news)

1. Sign in as **Arjun Desai** (agent) or **Pooja Trivedi** (agent2). **Today** shows "Price news at 1 project"; tap it (or **Inventory → Price news**).
2. **Sabarmati Skyline** shows 4 prices down (about 4.5%) and 2 new homes. **Visat Heights** shows a small rise that the owner already told buyers about.
3. **Tell buyers** opens the project. Pick the news at the top: **Prices down**, **New homes**, **Price rise coming** (pick the day) or **Prices up**. The homes it is about are listed.
4. The **news line** is filled in for you ("Prices reduced on 4 homes at Sabarmati Skyline"); change it if you like. It goes into the **Price update** WhatsApp template.
5. The buyers in your list who fit those homes are ticked when they can get it. Buyers without marketing and WhatsApp consent, or told about this project in the last 14 days, can't be ticked. **Send** and the result says how many went.
6. Each unit's **Matching buyers** page now shows its **Price history**. Editing a unit's price, applying a price sheet or uploading units adds to the news automatically.

## What to click (M36 win-back lost leads)

1. Sign in as **Pooja Trivedi** (agent2). **Today** shows "2 lost leads worth another try"; tap it. (Arjun sees his one; owner and manager see all three samples.)
2. Each card shows when and why the lead was lost, what they wanted, and units that fit them now, with **New** on units added since.
3. **Reopen** puts the lead back at the first open stage with the same owner and a call-back on tomorrow's list. **WhatsApp check-in** sends a template; the lead stays lost and comes back in 30 days if nothing happens. **Snooze** hides it for 30, 90 or 180 days. **No more tries** drops it.
4. The tiles count leads reopened this financial year and how many of those booked.
5. On any lead, moving it to **Lost** now asks for a reason from a short list, plus an optional note (also in the quick actions panel on the Leads list).
6. **Settings → Win-back for lost leads** (owner, admin): switch it off, change 90 days to 30, 60 or 180, and pick reasons that never come back (Bought elsewhere and Not interested by default).

## What to click (M35 duplicate cleanup)

Sign in as the owner, admin or sales manager (agents and telecallers cannot merge).

1. **Leads**: a **2 possible duplicates** button sits in the header when the morning check found any.
2. **Possible duplicates**: each card says why (Same phone, Same name, …). The two leads are side by side with masked phone and email, stage, owner, dates and how much history each has. **More history** marks the suggested lead to keep; pick the other radio to keep that one instead.
3. **Merge into …** moves everything from the other lead onto the one you keep: notes, timeline, follow-ups, site visits, calls, quotes, bookings, booking papers, leases, shared links and WhatsApp chats. The other lead is closed as merged, never deleted.
4. **Not the same person** keeps the two apart; that pair never comes back.
5. **Check now** runs the check at once (it also runs every morning before the digest).

Merging from a lead's own page (the duplicate warning) now also carries follow-ups, visits, calls, quotes, papers, leases and links; before, those stayed behind.

## What to click (M34 lead handover)

**On Team.** Sign in as Nidhi Mehta (`manager@…`), Rakesh Patel (`admin@…`) or the owner, open **Team** and pick the
**Handover** tab.

- **Whose leads?** Pick a person (for example Pooja Trivedi). You see their open leads, open
  follow-ups and upcoming site visits.
- **Why**: **Going on leave** (pick the day they are back; their leads go back to them at 7 am
  that day) or **Leaving the firm** (the leads stay with the new people for good).
- **Who takes them**: **One person**, **Split evenly** (pick several people; those with fewer open
  leads get more), or **By project** (pick a person for each project's buyers, and one for leads
  with no project yet).
- **Hand over** moves the leads, their open follow-ups and their upcoming visits. Each new owner
  gets one notification ("Leads handed over to you") that opens their leads, and every lead's
  timeline shows the move.
- **Recent handovers** lists what moved and to whom. Running leave cover has **Bring back now**.
  On the return day it comes back by itself. Leads someone has since closed or given to another
  person stay where they are.

Only leads you can see are moved, and only people who can work leads (not channel partners or
Accounts) can take them. The sample data has last week's leave cover for Arjun Desai.

## What to click (M33 calendar sync)

**On Visits.** Sign in as anyone who has visits (for example Pooja Trivedi, `agent2@…`), open
**Visits** and tap **Add to my calendar** at the top right.

- **Make my calendar link**, then tap **Google Calendar**, **Outlook** or **iPhone or Mac**. The app
  opens with the link filled in; confirm there. Or copy the link and paste it into any calendar app
  that can subscribe to a calendar by URL.
- Your site visits show with a reminder 30 minutes before, and (if **Show my follow-ups too** is on)
  your open follow-ups. When a visit moves or is cancelled here, your calendar follows the next time
  the app checks (Google and Outlook check every few hours; iPhone can be set to more often).
- **What the events say**: **Private** (default) shows "Site visit · Sabarmati Skyline" and "Call";
  **First names** shows "Site visit with Priya" and the follow-up's title. Phone numbers and
  addresses are never in the calendar; each event links back to the lead here.
- **New link** stops the old link at once (use it if the link leaks). **Stop syncing** ends it.
- The button reads **Calendar synced** once you have a link. Nidhi Mehta (`manager@…`) already has
  one in the sample data.

**For the firm.** Owners and admins can switch calendar links off in **Settings** (**Calendar
links**); that stops every member's link at once.

## What to click (M32 morning digest)

**On Today.** Sign in as anyone (for example Nidhi Mehta, `manager@…`) and look at **Your morning
digest** under the numbers at the top.

- **Needs attention** shows what is waiting on you: new leads waiting for a first call, hot leads
  quiet for 3+ days, leads that went cold, and buyer payments due this week or overdue. Tap one to
  open that list.
- Managers also see **Your team: yesterday and today**: new leads, visits done, no-shows and
  bookings from yesterday, and today's team visits and overdue follow-ups.
- **See the email** shows the email exactly as it would go out now. It holds only counts, the
  first visit's time and project, and a link back to Today: never a buyer's name, phone number or
  email.
- **Email me this every morning** switches your own email off or on.

**For the firm.** Owners and admins can switch the email off for everyone in **Settings** (bottom
of the firm page, **Morning digest email**).

**When it goes out.** At 7:30 am IST every day (the worker sends between 7:30 and 11 am; on Vercel
a daily cron runs at 7:31). Each person gets at most one a day, and nobody gets one on a day with
nothing on. The live demo has no real email provider, so there the emails are only written to the
server log; the Today card and preview work as normal.

## What to click (M31 site visit day)

**On the agent's phone.** Sign in as Pooja Trivedi (`agent2@…`) and open **Visits**
(bottom bar) → **Today**.

- **Today, live** at the top counts today's visits: planned, on the way, at site, done, no-show,
  and the average buyer rating. It updates by itself every 30 seconds.
- Aakash Thakkar is already **At site**, checked in about 80 m from Koteshwar Greens.
- On Priya Soni's visit, tap **On my way** (the chip turns amber), then **Check in** when you
  reach the site. The phone asks to share location once: allow it and the card says how far you
  are from the project. Say no and you are still checked in, marked "without location". Only the
  agent on the visit sees these two buttons.
- Tap **Finish visit**. Pick the buyer's interest, what they liked, what held them back and
  **What's next**. Every next step except "Not interested" adds a follow-up task for you
  (for example "Ready to book" → "Send the cost sheet and booking steps", due tomorrow).

**The buyer's rating.** On the finished visit tap **Copy rating link** and send it to the buyer
on WhatsApp (or add `{{visit.rating_link}}` to a WhatsApp template in **Settings → WhatsApp**).
The buyer opens it without signing in, taps 1–5 stars and can add a note. The link works once
and for 7 days. The agent and the lead owner get a notification, and the stars show on the
visit card. Neel Pandya's visit already has a 5-star rating.

**For managers.** Sign in as Nidhi Mehta (`manager@…`) → **Visits → Today** to watch your
team's visits as they happen.

## What to click (M30 portal listing feed)

**Write a listing.** Sign in as Pooja Trivedi (`agent2@…`) and open **Inventory → Portals**.

- **Listings** shows every portal listing: green **On portals** means the portals get it now.
- Under **Homes not on portals yet**, click **Write listing** next to the Shivalik Greens flat.
- Type a headline and description and click **Write listing**. Phone numbers and emails are
  refused here: portals show your firm's contact instead, and owner details and the flat number
  are never sent.
- Click **Add a photo** (JPG, PNG or WEBP, up to 4 MB, up to 12). The first photo is the cover;
  the star makes another one the cover.
- Click **Publish**. A home only goes out while it is available: when it is booked, sold, rented,
  held or blocked it drops out of the feeds by itself, and comes back when it is free again.
  **Pause** takes it off the portals.

**Give a portal the feed.** Sign in as an owner or admin (feeds hold your listings, so only they
can make them). In **Inventory → Portals → Portal feeds**, click **Add feed**, pick the portal,
whether it carries resale, rental or both, and the name and mobile buyers should contact. Copy
the **Feed link** and send it to the portal's listing team. **Switch off** stops the link at once.

**Going live.** Each portal (99acres, MagicBricks, Housing.com, NoBroker) needs a broker or
builder package and sets up the feed on their side once. All feeds use one documented format:
XML by default, JSON with `?format=json`. Each `<listing ref="HZ-1004" type="sale|rent">` has
`headline`, `description`, `propertyType`, `bedrooms`, `carpetAreaSqft`, `superAreaSqft`,
`floor`, `totalFloors`, `facing`, `furnishing`, `ageYears`, `parkings`, `priceINR` (sale) or
`rentMonthlyINR`, `depositINR`, `maintenanceMonthlyINR` and `availableFrom` (rent), `location`
(`society`, `locality`, `city`, `lat`, `lng`), `photos` (links that work while the listing is in
the feed) and `updatedAt`; `agency` holds your firm's name and the feed's contact. Enquiries from
portals keep coming in through the portal email capture (M3).

## What to click (M29 WhatsApp inbox)

**Your chats.** Sign in as Pooja Trivedi (`agent2@…`). **Inbox** is in the menu (under **More** on
a phone) with a count of chats that have new messages. **Mine** lists chats on your own leads;
**Unassigned** is chats on leads with no owner yet; **All** is every chat you can see; **Done** is
chats you put away.

- Click **Priya Soni**. Her photo and question show on the left. Opening the chat clears its
  unread count.
- Type a reply and click **Send on WhatsApp**. It shows on the right with ticks (green when read).
- Under the box it says until when free replies are allowed: WhatsApp allows them for 24 hours
  after the buyer's last message. After that, use **Send a template** (open **Rohan Bhatt** in
  **All** as a manager to see this).
- **Mark done** puts the chat away until the buyer writes again; **Reopen** brings it back.
- **Open lead** goes to the lead; on the lead, **Open chat** comes back.

**Try it without WhatsApp.** The demo has no WhatsApp Business number, so nothing really goes
out. To see a buyer write in, click **Try a test message from this buyer** in a chat, or **Try a
message from a new number** under the list: a new lead is made and routed, as it would be for a
real new number. These test buttons do not exist on a live firm.

**Going live.** An admin connects the firm's WhatsApp Business number in **Settings → WhatsApp and
calls** and, in the Meta app, subscribes the webhook shown there to **messages** as well as
message status. Buyer messages then arrive in the Inbox by themselves. A new number becomes a lead
named after the buyer's WhatsApp profile name, with their consent recorded as "WhatsApp message".

## What to click (M28 booking papers)

**On a booking.** Sign in as Accounts (`accounts@…`) or an owner or admin, open **Bookings** and
then **Kiran Chauhan**. The **Booking papers** card is under the payment schedule:

- The **booking form** (`BF/2026-27/0001`) was already sent and is **Waiting for buyer**.
- The **allotment letter** is a **Draft**. Click **PDF** to see it (it has a large DRAFT mark),
  then **Send to buyer**.
- **Withdraw** takes a paper back. A new one of that kind can then be made with **Make booking
  form** or **Make allotment letter**.

Each paper is a snapshot: the particulars (buyer, project and RERA, flat, area, agreement value in
figures and words, dates), the payment schedule, and the firm's wording. Changing the booking
later does not change a paper already made. Phone, email and PAN are never printed.

**As the buyer.** Copy the **Buyer link** from the Buyer page card and open it in a private
window. Type the last 4 digits of Kiran's mobile (`0108`). **Papers to read** lists both papers:

- **Read the booking form** opens the PDF.
- **Accept**, then **Send me a code**. The demo and your own computer have no real SMS service
  (`SMS_PROVIDER=console`), so the 6-digit code is written to the server log instead of a phone:
  in the `pnpm dev` terminal locally, or on the live demo in Vercel → the project → **Logs**
  (search for `is your code`). Type it, tick "I have read…", and click **Accept now**. With a real
  SMS provider set up (`msg91`), the buyer gets it on their mobile, or by email when there is no
  mobile on file.
- **Ask for changes** on the allotment letter, type what to change and click **Send**.

Back on the booking (refresh), the form shows **Accepted** with the time and how it was confirmed,
the letter shows **Changes asked** with the buyer's words, and the agent who owns the booking gets a
bell: "A buyer answered a booking paper". The accepted PDF ends with the acceptance and a content
fingerprint.

On the live demo (updated without re-seeding) there are no sample papers yet: on Kiran Chauhan's
booking click **Make booking form**, then **Send to buyer**.

**Your wording.** As the owner, open **Settings → Buyer page** and scroll to **Booking papers**.
Edit the wording using the placeholders listed (like `{{buyer.name}}` or `{{booking.value_words}}`)
and click **Save wording**. A misspelt placeholder is refused. **Use built-in wording** goes back.

## What to click (M27 lead scores and hot list)

**See why a lead is hot.** Open any open lead. Next to the stage there is a chip such as
**Hot · 92**. In the right column, the **Lead score** card shows the score on a 0–100 bar
(cold below 40, warm from 40, hot from 70) and **Why this score**: each reason with its points,
for example "Said they are interested on a call +15" or "Quiet for over a month −10".

**Change it.** Log a call with the outcome **Interested**, plan a site visit, or send a cost
sheet and open its link. The score updates straight away. It also drifts down by itself as a lead
goes quiet (checked every few minutes by the worker, and once a night on the live site).

**Today.** An agent (`agent@…`) sees **Call these first**: their own warm and hot leads, hottest
first, each with its main reason. A manager or owner sees **Hottest leads in your team** with the
owner's name, and **Hot leads that went cold this week**. In the sample data, Aakash Thakkar
(negotiation, quiet for five weeks) has just dropped out of Hot.

**Leads list.** Pick **Hottest first** in the sort box and **Hot**, **Warm** or **Cold** in the
score box. Each row shows its score chip. **Save as list** keeps both.

**Bell.** When a hot lead goes cold, its owner gets one notification: "A hot lead is going cold.
Call them today".

On the live demo the scores fill in after the nightly run or the next call, visit or quote on each
lead.

## What to click (M26 cost sheets and quotes)

**Make a quote.** Open a lead. The **Quotes** card sits in the right column under Bookings.

1. Press **New quote**. Pick the **Project** and the **Flat** (only free or held flats, not
   rentals). The **Cost sheet** on the right fills in from the project's price list: basic price
   (area × rate, with the floor rise), the price list's charges (PLC, parking, club), the
   agreement value, GST, stamp duty, registration and the **Total cost**.
2. Optional: a **Discount** (comes off the basic price), a different **GST %** or **Stamp duty %**,
   **Woman buyer** (Gujarat waives the 1 % registration fee), **Other charges** paid outside the
   agreement (legal fees, maintenance deposit), how long it is **Valid for** (7, 15 or 30 days)
   and a **Note for the buyer**.
3. Press **Save quote**. It gets a number like `QT/2026-27/0003` and opens on its own page.

A flat without a price list uses its listed price (resale flats: no GST).

**On the quote page.** **Download PDF** (a branded one-page cost sheet), **Copy buyer link**,
**Send on WhatsApp** (pick a template that has the new **Quote link** field; the sample firm has
"Your cost sheet"), **Send by email** (when the buyer has an email), **Book this flat** (opens
the booking form with the buyer and flat filled in) and **Withdraw quote** (the link stops
working). The side panel shows when it was sent and how often the buyer opened it.

**The buyer's link.** No sign-in. The buyer sees the flat, every charge and the total, and can
download the PDF. It shows no phone, email or other quotes. It works until 30 days after the
quote's valid-till date, or until it is withdrawn or the flat is booked.

**When the flat is booked** for that buyer, their open quotes for it show **Booked** and link to
the booking.

Who can do what: anyone who can edit a lead and see inventory (Owner, Admin, Sales managers,
Sales agents, Telecallers) makes and sends quotes for leads they can see. Everyone who can see the
lead can open its quotes and the PDF.

**Try it.** Sign in as `manager@sabarmati.example.com` and open **Leads → Rohan Bhatt**: a 4 BHK
quote with a ₹2 L discount waits to be sent. **Manish Agarwal** has a 3 BHK quote that was sent
and opened twice. Press **New quote** on either to make another.

## What to click (M25 home loan desk)

**On a booking.** Open any booking: the **Home loan** card sits under the payment schedule.

1. Press **Start loan file**. Enter the bank, and if you know them the amount applied for, the
   interest rate and the tenure (the card then shows the EMI).
2. **Documents**: tick each document as the buyer hands it in. Add any other document the bank
   asks for. Only the tick is kept, never the document or its number.
3. Press **Update** as the loan moves on: **Applied**, **Sanctioned** (enter the sanctioned
   amount and the date the sanction letter runs out), **Paying out** and **Paid out** (enter what
   the bank has paid so far). Set a **Next follow-up** day and what to chase.
4. **Rejected** or **Withdrawn** closes the file with a reason.

The booking's own loan fields (shown to the buyer on their page) follow the file.

**Reminders.** On the follow-up day, and once when a sanction letter runs out within 15 days
with money still to pay out, the booking's owner gets a bell notification that opens the
booking.

**Referral fee.** If the bank pays your firm a fee, enter its rate (for example 0.35 %). The card
shows the fee expected on what has been paid out. Accounts press **Mark received** when it comes
in.

**Bookings → Loans** lists every loan file you can see: open files, the ones needing attention
(follow-up due or sanction running out), paid out and closed, with the amounts sanctioned but
not yet paid out and the referral fees still to collect.

Who can do what: Owner, Admin, Sales managers, Sales agents and Accounts update loan files on
bookings they can see (agents: their own and their team's). Only Accounts (and Owner, Admin)
record the referral fee.

**Try it.** Sign in as `manager@sabarmati.example.com` and open **Bookings → Loans**: Kiran's
SBI loan is part paid out with a follow-up due today; Rohan is still handing in documents.
Sign in as `accounts@sabarmati.example.com`, open Kiran's booking and press **Mark received**.
The live demo was updated without re-seeding, so there start a loan file from any booking.

## What to click (M24 campaigns and ad results)

**Open it**: **Campaigns** in the sidebar (on a phone: **More → Campaigns**). Owner, Admin and
Sales managers send campaigns. Accounts (and Owner, Admin) record ad spend.

**Send a campaign.** Press **New campaign**.

1. Give it a name and pick **WhatsApp** or **Email**.
2. Under **Who gets it**, pick the leads: open, won or lost; stages; source; buy, rent or invest;
   BHK; localities; tags; lead owner; when they were added; or how long they have been quiet. The
   **Reach** card on the right counts live: how many will get it, and how many are left out
   because they haven't agreed to marketing on that channel or have no number or email.
3. For WhatsApp, pick an approved **marketing** template (add one in Settings → Follow-ups with
   category Marketing). For email, write a subject and the email; `{{first_name}}`,
   `{{agent_name}}` and `{{firm_name}}` are filled in for each person.
4. Press **Send…** and choose **Send now**, or **On a day** (it goes out at 10 am that day).
   **Save draft** keeps it for later.

Managers reach only their team's leads; Owner and Admin reach everyone.

**After sending**, open the campaign to see who was on the list, how many it was sent to,
delivered and read (WhatsApp), who was left out and why, and the site visits and bookings that
followed within 30 days. **Stop campaign** stops a scheduled or sending campaign.

**Opting out.** Every email ends with a stop link. A buyer who presses it, or replies STOP to a
WhatsApp message, gets no more campaigns (their marketing consent is withdrawn; visit and booking
messages carry on). It shows on the lead's consent list.

**Ad spend and results** (second tab):

- **Add spend**: month, source (for example Property portal), an optional ad campaign name (for
  example "99acres"; it matches the lead's sub-source) and the amount.
- Pick **This month**, **Last month**, **Last 3 months** or **This financial year**. Owner and
  Admin see, per source and ad campaign, the leads added in that period, cost per lead, site
  visits, cost per visit, bookings, cost per booking, brokerage earned and the return on spend.

**Try it.** Sign in as `owner@sabarmati.example.com` and open **Campaigns**: the sample WhatsApp
campaign went to the two buyers who agreed; the email is a draft. **Ad spend and results** has
this month's spend. The live demo was updated without re-seeding, so there record consent for a
buyer (open the lead, then **Record consent** and tick Marketing), add some ad spend, then send a campaign.

## What to click (M23 team targets)

**Open it**: **Team** in the sidebar (on a phone: **More → Team**). Owners, Admins, Sales
managers, Accounts, agents and telecallers can open it; channel partners can't.

**Targets tab.** Use the arrows by the month to look back (future months are hidden).

- Each row shows a person's site visits done, bookings and booking value against their target,
  with a bar and their rank. The top cards add up the team.
- Managers (and Owner, Admin) press **Set target** (or **Change target**) on a row and fill in
  **Site visits done**, **Bookings** and **Booking value**. Leave a box empty for no target.
- **Copy last month's targets** fills in everyone who has no target yet this month.
- Managers see their own team. Agents and telecallers see where they stand.

**Incentives tab.**

- Accounts, Owner and Admin set the **Incentive plan**: switch on **Pay incentives on bookings**,
  the **share of the brokerage** for the agent who closed the booking (for example 10%) and an
  optional **bonus** for meeting the month's booking-value target. Press **Save plan**.
- Press **Work out** (for example **Work out December 2026**) after the month's bookings are in.
  You can press it again: waiting amounts follow changes, approved and paid ones never change.
- **Approve all N waiting**, then **Mark paid** on each one with the date and a reference (salary
  run or UTR). **Cancel** takes one off with a reason. Nobody can approve their own incentive.
- If a booking is cancelled, its waiting or approved incentive is cancelled too. A paid one is
  flagged so you can recover it.
- Everyone else sees only their own incentive.

**On Today**, anyone with a target this month gets a **Your month** card with their progress.

**Try it.** Sign in as `manager@sabarmati.example.com` and open **Team**: change Pooja Trivedi's
bookings target. Then sign in as `accounts@sabarmati.example.com`, open **Team → Incentives**,
approve the three waiting incentives and mark one paid. The live demo was updated without
re-seeding, so there set a few targets and the plan first, then press **Work out**.

## What to click (M22 brokerage collections)

**Open it** (Owner, Admin, Accounts): **Bookings → Collections**.

- The top cards show **Still to collect**, **Overdue**, **Not billed yet** and **Collected** this
  financial year (with TDS deducted).
- The five tiles split what you are owed by age: not due yet, 1–30, 31–60, 61–90 and over 90 days
  late.
- **Who owes you** lists each developer (and lease client) with the same split and the next
  follow-up date. **Statement (PDF)** makes a statement of account for that developer: their
  invoices, payments received, TDS and balance. Send it to their accounts team when you chase.
- **Open invoices** puts the most overdue first. Press **Add follow-up** to write what was said, the date
  they promised to pay and when to call again. On that day you get a reminder in the bell. The
  notes also show on the invoice page.
- **Not billed yet** lists brokerage you earned on confirmed bookings and leases but have not put
  on an invoice. Open the booking and press **Raise invoice**.
- **TDS certificates** lists payments where the developer deducted TDS. When their Form 16A comes
  in, press **Form 16A received** so your CA can claim the credit.
- **Export for your CA (CSV)** downloads all of it with your name and the time on it. Buyer names
  and notes are left out.

**Try it.** Sign in as `accounts@sabarmati.example.com` and open **Bookings → Collections**. The
sample invoice from Riverfront Developers is part paid, about 25 days late and has a follow-up
note. The live demo was updated without re-seeding, so there record a payment on an issued invoice
(with some TDS) and add a follow-up first.

## What to click (M21 payment reminders)

**Switch reminders on** (Owner and Admin): **Settings → Buyer page → Payment reminders**.

1. Turn on **Send payment reminders to buyers**.
2. Tick the days before the due date (15, 7, 3 or 1 days). Under **While overdue, remind**, pick
   every 3, 7 or 15 days (or Never) and a limit.
3. Choose **Email**, a **WhatsApp template**, or both, then **Save**. For WhatsApp, make a template
   in Settings → Follow-ups that uses the payment fields (instalment, amount, due date, buyer link).

Reminders go out only between 9 am and 8 pm, for confirmed bookings, for unpaid instalments with a
due date, and only when the buyer agreed to that channel. Each reminder carries the amount still
to pay and the buyer page link (made by itself if the booking has none). On the live site a daily
check runs at about 10 am. If you also use the **Instalment due** workflow from M17, keep only one
of the two, or buyers get two messages.

**On a booking** (Owner, Admin, Sales manager, Accounts): the **Payment reminders** card on the
right shows On, Paused or Off and the last 10 reminders. Pick an instalment and press **Send
reminder now**, or turn on **Pause automatic reminders** (for example while a loan is being
disbursed). **Payment statement (PDF)** downloads the schedule with paid and due amounts.

**The buyer** can press **Download statement (PDF)** on their buyer page. The statement is not a
demand letter: it says so, because demand letters come from the developer.

**Try it.** Sign in as `accounts@sabarmati.example.com`, open **Bookings → Kiran Chauhan** and
look at the Payment reminders card (one sample reminder). Press **Send reminder now**. In the demo,
emails go to the server log, not a real inbox. The live demo was updated without re-seeding, so
there turn reminders on in Settings first.

## What to click (M20 buyer portal)

**Choose how buyers sign in** (Owner and Admin): **Settings → Buyer page**. Pick **Last 4 digits
of their mobile** (quick) or **A 6-digit code sent to their email** (safer; buyers with no email
on file are asked to call you), then **Save**. After 5 wrong tries a link pauses for 30 minutes.

**Give a buyer their page** (Owner, Admin, Sales manager, Accounts):

1. Open **Bookings** and the buyer's booking. The **Buyer page** card is on the right.
2. Press **Make buyer link**, then copy the link and send it to the buyer (WhatsApp or email).
   The card shows how often the buyer opened it.
3. **Switch off** stops the link and signs the buyer out. Cancelling the booking does the same.

**Share documents**: on the lead's **Documents** tab, turn on **Buyer can see** next to a file
(an allotment letter, a demand letter). Payment receipts uploaded on the booking show on the
buyer page by themselves.

**What the buyer sees** (no password, no app): their flat and project with RERA number, the
booking status and dates, the agreement value, the home-loan status, their relationship manager,
the payment schedule with paid, still to pay and overdue totals, receipts, and the shared
documents. Never commission, notes or anything else about the firm. They stay signed in on that
device for 12 hours and can **Sign out**. Every sign-in, lock and file opened is in the audit log.

**Try it.** Sign in as `accounts@sabarmati.example.com`, open **Bookings → Kiran Chauhan** and
copy the buyer link (on the live demo press **Make buyer link** first). Open it in a private
window and enter **0108** (the last 4 digits of Kiran's sample mobile).

## What to click (M19 channel partner portal)

**Set up a partner** (Owner and Admin):

1. Invite the outside broker in **Settings → Members** with the role **Channel partner** (free, no
   paid seat).
2. Open **Settings → Channel partners**. Choose how long a registered buyer stays the partner's
   (30, 60, 90 or 180 days) and press **Save**. Press **Set up** next to the partner to enter their
   business name, RERA agent number and payout (% of the agreement value).

**What the partner sees** (sign in as a channel partner):

1. **Today** is their own home: buyers registered, protected now, site visits done, booked, the
   payout due and paid, and their terms.
2. **Register a buyer** adds a buyer. The buyer is theirs for the firm's number of days. A buyer
   the firm already has is refused, without saying who has them.
3. Each buyer shows the stage, whether the site visit is done and until when they are protected.
   **Your payouts** lists every payout and when it was paid.

**When the buyer books:**

1. Record the booking as usual. If the buyer was registered by a partner and still protected on
   the booking date, the partner's payout is created at their rate, and they get a bell alert.
   This also works if the buyer later came in directly on another enquiry.
2. A tentative booking waits until it is confirmed. A new agreement value changes a payout that
   is still due; cancelling the booking cancels an unpaid payout.
3. **Bookings → Partner payouts** (Owner, Admin, Accounts) lists what is due. **Mark paid** takes
   the date and the UTR or cheque number. Owner and Admin can **Change rate** for one payout.

**On the lead** (staff): a note says which partner registered the buyer and until when. Owner and
Admin can **Extend 30 days** or **Release** with a reason (no payout from then on). Everything is in
the audit log.

**Try it.** In a freshly seeded copy, sign in as `partner@sabarmati.example.com` (Vikram Brokers):
three buyers and one payout due. The live demo was updated without re-seeding, so there: invite
a channel partner in Members, set them up, sign in as them and register a buyer, then record a
booking for that buyer as staff.

## Deploy a demo (Vercel + Supabase)

Step by step: [docs/deploy-vercel.md](./docs/deploy-vercel.md). In short: create a Supabase project
(Mumbai), add one GitHub secret and press **Actions → Set up demo database → Run workflow** (or run
`pnpm deploy:db --seed` with a git-ignored `.env.deploy`), then import the repository in Vercel and
paste the listed environment variables. No terminal is needed. A demo holds fictional data only.

## Commands

| Command                                  | Does                                                                             |
| ---------------------------------------- | -------------------------------------------------------------------------------- |
| `pnpm dev` / `pnpm build` / `pnpm start` | Next.js app                                                                      |
| `pnpm worker`                            | pg-boss worker (lead imports, retention sweep, audit chain check, billing)       |
| `pnpm db:up`                             | Postgres 16, MinIO and Mailpit in Docker                                         |
| `pnpm db:roles`                          | Create or update the roles `homediza_owner`, `homediza_app` and `homediza_auth`  |
| `pnpm db:generate`                       | drizzle-kit generate (then add FORCE RLS and grants by hand)                     |
| `pnpm db:migrate`                        | Apply migrations as the owner, set up the job schema                             |
| `pnpm db:seed` / `pnpm db:reset`         | Seed the sample firm / drop, recreate, migrate and seed                          |
| `pnpm platform:admin <email>`            | Make a signed-up user a platform admin (`--remove` to undo); owner role          |
| `pnpm typecheck` / `pnpm lint`           | TypeScript strict, ESLint (including project security rules)                     |
| `pnpm test`                              | Unit tests and database tests (uses `homediza_test`)                             |
| `pnpm test:isolation`                    | Tenant isolation suite: every action, query and route, plus RLS catalogue checks |
| `pnpm e2e`                               | Playwright against a production build on port 3100 with `homediza_e2e`           |

**Browser tests and sign-in limits.** Each sample account types its password once per run; later
tests reuse that session (`signIn` in `e2e/helpers.ts`), and `owner.spec.ts` still tests the real
sign-in form. A full run makes about 15 password sign-ins (at most 3 per account), well under the
limits of 10 per account per 15 minutes and 60 per IP per 10 minutes, which are not relaxed for
tests. New tests can sign in as any sample account without counting how often it was used.

## Security in one screen

- **Tenant isolation:** Postgres RLS (ENABLE + FORCE) on every business table, driven by
  `app.tenant_id`. The app connects as `homediza_app`, which cannot bypass RLS and owns nothing.
  `pnpm test:isolation` proves firm A cannot read or change firm B's data through any action, query
  or route, or through raw SQL.
- **Access control:** one policy module (`src/server/policy`); every action and route declares a
  permission. TOTP 2FA for owners and admins is parked (ADR 0015).
- **Encryption:** AES-256-GCM per-tenant data keys wrapped by KMS (local key in development). Login
  emails and phones are encrypted too, with HMAC blind indexes for lookup.
- **Audit:** append-only, hash-chained `audit_events`, verified nightly.
- **Billing:** plans and invoices are ordinary firm tables under RLS; the platform view reads each
  firm through the same locked path with server-signed firm codes (ADR 0017).
- **Web:** nonce-based strict CSP, HSTS and security headers, HttpOnly SameSite cookies, Origin checks,
  rate limits, idle timeout, device list with remote sign-out.
- **DPDP:** [docs/dpdp.md](./docs/dpdp.md) and the
  [breach-response runbook](./docs/breach-response-runbook.md). Decisions are in
  [docs/decisions](./docs/decisions).

# Courier Software

Courier / cargo ERP to replace the current ITD admin panel. Phase 1 covers
booking (AWB), rate management, in-scan, bagging and manifest, tracking,
invoicing with GST, and users / roles / permissions, with carrier
integrations through aggregators (HPL, Skynet, Star Door to Door) built so
more carriers can plug in later.

| Part | Stack |
| --- | --- |
| `apps/api` | Node.js 22, TypeScript, NestJS, PostgreSQL via Prisma, Zod validation, JWT auth |
| `apps/web` | Next.js (React) admin panel |


## Run it on your own computer (Windows, SQLite)

For testing on one PC. No database server is needed: the data is kept in one file (`apps/api/local.db`), and carriers, SMS / WhatsApp / email, payments and e-invoice all run in test mode, so nothing leaves the computer.

1. Install **Node.js LTS** (20 or newer) from https://nodejs.org (keep the default options).
2. Get the code: on GitHub open the repository, **Code → Download ZIP**, and unzip it (for example to `C:\courier-software`). Or with Git: `git clone https://github.com/gyanenderdev/courier-software.git`.
3. Double-click **`start-local.cmd`** in that folder.
   - The first time it installs everything, creates the database with demo data and builds the screens. This takes 5–10 minutes.
   - It then opens http://localhost:3000 in the browser. The admin email and password are shown in the window and saved in `LOCAL-LOGIN.txt`.
4. Keep the black window open while you use the software. Close it (or press Ctrl+C) to stop.

Next time, double-click `start-local.cmd` again: it starts in under a minute.

Other commands (from a Command Prompt in the folder):

| Command | What it does |
|---|---|
| `node scripts\local.mjs start` | Start (sets up first if needed) |
| `node scripts\local.mjs setup` | Install again and rebuild after you download new code |
| `node scripts\local.mjs reset` | Delete the local database and start fresh with demo data |

Notes:
- After downloading a newer version of the code, run `node scripts\local.mjs setup` once.
- If port 3000 or 4000 is busy, close the other program using it and start again.
- `apps\api\.env` holds the local settings (made on first run). It is never uploaded to GitHub.
- The same tests run on SQLite and PostgreSQL in CI. The live server will use MS SQL Server (planned) or PostgreSQL.

## Run locally

```bash
# 1. Database
docker compose up -d                      # or use any PostgreSQL 16

# 2. API (http://localhost:4000/api)
cd apps/api
cp .env.example .env                      # fill JWT_SECRET, SEED_ADMIN_* etc.
npm install
npx prisma migrate deploy
npm run db:seed                           # roles + first admin
npm run db:seed -- --demo                 # optional: demo company, hub, customer, services, rates
npm run dev

# 3. Web (http://localhost:3000)
cd ../web
cp .env.example .env.local
npm install
npm run dev
```

Tests: `cd apps/api && npm test`. The end-to-end flow test runs when
`TEST_DATABASE_URL` points at a database whose name ends in `_test` (it empties
that database first).

## What Phase 1 does

- **Booking (AWB):** auto AWB series or manual number, shipper/consignee, boxes
  with volumetric weight, items with HS code, live rate on save, label from the
  carrier, cancel with reason, audit log.
- **Rates:** sale contracts (per customer, or a general tariff) and purchase
  contracts (per vendor), by service and destination zone, weight-wise or
  box-wise slabs (FLAT, PER_KG, ADDITIONAL per step), minimum freight, fuel
  surcharge by vendor and date (or fixed per contract), extra charges. Rate
  calculator compares every service with margin.
- **Hub operations:** in-scan with scale weight (heavier weight re-rates),
  bagging by scan, manifest per vendor with flight / MAWB, close, dispatch,
  reopen (permission), CSV export.
- **Tracking:** manual events, carrier tracking sync (every
  `TRACKING_POLL_MINUTES`), status only moves forward, public tracking page at
  `/track/<AWB>` without prices or addresses.
- **Invoicing:** pick customer + period, preview unbilled AWBs, GST split
  (CGST+SGST in the same state, IGST otherwise), numbered series per billing
  company with no duplicates under load, print view, cancel releases the AWBs.
- **Users and roles:** the 11 roles of the old system with a per-module
  permission matrix (create / update / view / delete / history / export /
  import) plus special permissions (see vendor & purchase rate, edit weight
  after in-scan, unlock, carrier booking...). Users can be limited to hubs and
  given a login validity date.

## Phase 2: hub operations

- **Pickups:** pickup requests (customer, address, date/slot, pieces, priority),
  grouped into a pickup sheet for one pickup person; result per pickup
  (picked with the AWBs collected, or failed with a reason, which returns it to
  the pool). Pickup staff see only their own sheets.
- **Bulk import:** CSV template download, "check only" dry run, then import;
  every row is rated like a manual booking and bad rows are reported without
  stopping the rest.
- **Hub transfers:** load loose AWBs from one hub to another, dispatch,
  receive by scan at the other hub (moves the AWB to that hub), close with a
  shortage list.
- **Delivery (DRS):** run sheet per delivery person, hand-over marks AWBs out
  for delivery, delivered (receiver name) or not delivered (reason -> on hold),
  POD upload (JPG/PNG/PDF, checked by content, 5 MB max, stored under
  `UPLOAD_DIR`). Delivery staff see only their own DRS.

After upgrading an existing database, run `npm run db:seed -- --sync-roles`
to give the built-in roles the new permissions (it only adds, never removes).

## Phase 3: accounts

- **Receipts**: money received from a customer, with TDS, split across invoices
  (or left on account). Numbered `RC/<company>/00001`. Cancel = cheque bounce.
- **Credit / debit notes**: GST notes `CN/<company>/…`, `DN/<company>/…`. A note
  against an invoice follows that invoice's CGST+SGST or IGST and can't exceed
  what is still open on it.
- **Ledger and outstanding**: customer statement with opening/closing balance
  and CSV export; outstanding with 0-30 / 31-60 / 61-90 / 90+ ageing, unbilled
  AWB value and exposure against the credit limit.
- **Credit limit**: a CREDIT booking that would take outstanding + unbilled over
  the customer's limit is refused, unless the user has `accounts:credit_override`
  (Director/Manager). Limit 0 means no limit.
- **Vendor bills**: enter the aggregator's bill with AWB-wise lines (paste or
  upload CSV `awb,weight,amount`; AWB or forwarding no. both match). The
  reconciliation shows MATCHED / HIGHER / LOWER / NOT_FOUND / DUPLICATE per line,
  the total over-billed, and our AWBs in the period the vendor hasn't billed.
- **Vendor payments** and vendor statement (what we owe).
- An invoice with receipts or notes against it can't be cancelled until those are.

New permission modules `accounts` and `purchase`; on an existing database run
`npm run db:seed -- --sync-roles` once.

## Phase 4: CRM

- **Complaints** (`/tickets`): open from an AWB (customer filled in) or for a
  customer; type, priority, assignee. SLA due time from priority (urgent 4h,
  high 24h, medium 48h, low 72h), past-SLA flag, conversation with internal
  notes, status history, resolution required before resolve/close. "Raise
  complaint" button on the AWB page.
- **Sales inquiries** (`/inquiries`): lead with source, volume, destinations and
  expected business; stages New → Contacted → Quoted → Negotiation → Won/Lost
  (lost needs a reason). "Convert to customer" creates the customer master.
- **Follow-ups** (`/follow-ups`): calls/visits on an inquiry, customer or
  complaint; today / missed / upcoming; marking done can plan the next one.
- **Tasks** (`/tasks`): staff to-dos with due time and priority. Without
  `crm:update` you see only tasks given to you or by you.
- **CRM dashboard** (`/crm`): open / past-SLA / unassigned complaints,
  pipeline by stage and value, 90-day conversion, today's follow-ups.

## Phase 5: customer portal

Customers sign in on the same login page and land on `/portal`; staff and
customer logins never see each other's screens (the API enforces it too).

- **Portal logins**: staff open Customers → "Portal logins" to add, disable or
  reset a login for that customer. These users get the `Customer` role
  (`portal:use` only) and are tied to the customer. After upgrading run
  `npm run db:seed -- --sync-roles` once so the role exists.
- **Book shipment**: shipper/consignee, boxes, contents; "Show prices" lists
  only services the customer has a sale rate for, price excl. GST. Booked on
  credit, credit limit checked. Hub, AWB number and carrier push stay with staff.
- **My shipments / tracking**: own AWBs only, search and status filter, event
  timeline, label print, cancel while still BOOKED. Purchase cost, vendor and
  carrier logs are never sent. Carrier tracking no. is shown only if the
  customer's settings have `showForwardingNo: true`.
- **Pickups**: request with date and slot; goes to the hub in the customer's
  `settings.pickupHubId` (else the first active hub) for the pickup team.
- **Invoices & ledger**: final invoices with amount due, print view, account
  statement for any period.
- **Complaints**: raise (optionally for an AWB), see status and who is handling
  it, reply. Internal notes from staff are hidden. A customer reply on a
  "waiting for customer" ticket moves it back to "in progress".

## Phase 6: reports

Under **Reports** in the menu (`reports:view`; CSV export needs `reports:export`).
Days and months follow India time.

- **MIS summary** (`/reports`): AWBs, pieces, actual / chargeable kg and sale
  for a period, grouped by day, month, customer, service, vendor, destination,
  hub or status; filters for customer, service and invoiced / not invoiced.
  With `reports:profitability` it also shows purchase, profit and margin, and
  how many AWBs have no purchase cost yet. Cancelled AWBs are left out
  (except when grouped by status).
- **AWB register**: one line per AWB with charges, status, forwarding no. and
  invoice; the screen shows 500, CSV exports up to 50,000.
- **Sales register**: final invoices plus active credit / debit notes with
  CGST / SGST / IGST and net totals, CSV ready for GST work.
- **Pending AWBs**: everything not yet delivered, returned or cancelled, with
  age in days, last tracking update and counts by age and status.
- **Outstanding**: the accounts outstanding page now exports a CSV with ageing
  (needs `accounts:export`).

CSV cells that look like formulas are still escaped, but plain negative
numbers (credit notes) now stay numbers.

## Phase 7: SMS / WhatsApp / email alerts

Menu **Alerts** (`notifications:view`; changing templates and sending again
needs `notifications:update`). After upgrading run
`npm run db:seed -- --sync-roles` once.

- **What triggers an alert**: AWB booked, picked up, first in-transit update,
  out for delivery, delivered, on hold / RTO (from tracking, so manual, DRS and
  carrier updates all count), invoice raised, payment received, complaint
  registered, staff reply on a complaint (not internal notes) and complaint
  resolved.
- **How**: a background job (every `NOTIFY_INTERVAL_MS`, default 15 s) reads
  new records, fills the active templates and sends. Each alert goes once per
  AWB / invoice / reply and template, even if a carrier repeats a status.
  Failures retry after 1, 5, 15 and 60 minutes; permanent errors (bad address,
  missing template id) stop at once. The first run starts from "now", so
  switching alerts on does not send old history.
- **Templates** (`/alerts/templates`): per event, channel and recipient
  (customer, consignee, shipper); on/off, text with `{{placeholders}}`, test
  send. SMS needs the MSG91 / DLT template id and WhatsApp the approved
  template name; variables are sent in the order they appear in the text.
- **Alert log** (`/alerts`): every message with result, search by AWB, email or
  mobile, "Send again" for failed ones. The AWB page also lists its alerts.
- **Per customer** (Customers -> Alerts): extra alert email(s) / mobile and
  which channels or alerts to switch off (also stops messages to their
  consignees).
- **Providers** are set in `.env` only (see `.env.example`): email over SMTP,
  SMS via MSG91, WhatsApp via Meta Cloud API, or `log` for test mode where
  messages are recorded but not sent. A channel with no driver is off. Phone
  numbers need a country code unless they are Indian mobiles.
  The MSG91 and WhatsApp senders are drafts until tested with a real account.

## Phase 8: customs (CSB / CBE)

Courier customs under the Courier Imports and Exports (Electronic Declaration
and Processing) Regulations, filed on ECCS. Shipments leaving India are exports
(CSB-III documents, CSB-IV gifts / samples, CSB-V commercial up to ₹10 lakh);
shipments arriving are imports (CBE-XI documents, CBE-XII gifts / samples up to
₹10,000, CBE-XIII dutiable).

- **Worklist** (`/customs`): every international AWB, tabs To fill / Ready to
  file / Filed / On hold / Cleared. The AWB page has a "Customs" button.
- **Customs details** (`/customs/<awb>`): form, export invoice, currency and
  exchange rate (FOB / assessable value in ₹), IEC, AD code, GSTIN, KYC, LUT or
  IGST paid, state / district of origin, items with 8-digit HS codes. Filled in
  from the AWB and the customer master (IEC, AD code, LUT and its validity are
  on the customer). Checks run on every save; an entry is READY only when no
  check fails.
- **Batches** (`/customs/batches`): READY AWBs for one flight / MAWB, picked on
  the worklist or taken from a manifest. Per batch: ECCS file (CSV, one row per
  item), printable CSB / CBE for all AWBs, "Mark filed" with the ECCS numbers,
  then cleared / held per AWB. Filed entries are locked.
- **Settings** (`/customs/settings`): courier registration no., port codes,
  terminal name, per billing company.
- The ECCS file columns are our own layout until matched to the exact upload
  template in use. Permissions: `customs:*` (export needs `customs:export`).

## Phase 9: Tally export

Accounts entries go to Tally (TallyPrime / ERP 9) as an XML file imported via
Gateway → Import → Vouchers.

- **Ledger names** (`/tally/settings`): per company, the Tally company name,
  sales / GST / TDS / purchase / round-off ledgers, cash or bank ledger per
  payment mode, and voucher type names. Customer and vendor party ledger names
  default to their own name and can be overridden.
- **Export** (`/tally`): pick company, dates and entry types (sales invoices,
  credit / debit notes, receipts with TDS and bill-wise allocation, vendor
  bills, vendor payments), preview every voucher with debit / credit lines,
  then export. Exported entries are marked, so "only new" never sends them
  twice; every file is kept and can be downloaded again.
- **Party ledgers file**: XML to create the customer (Sundry Debtors) and
  vendor (Sundry Creditors) ledgers in Tally before the first voucher import.
- Needs `accounts:export` to export, `accounts:update` to change names.

## Phase 10: field app (pickup / delivery staff)

A phone app at `/field`, installable from the browser ("Add to Home screen"),
no Play Store needed. Pick Up Boy and Delivery Boy logins land there directly;
staff with `drs:update` also see "Field app (phone)" in the menu.

- **My work**: pickups on the person's open pickup sheets and AWBs on their
  dispatched DRS (`GET /api/field/work`, always only their own), with counts.
- **Pickup**: call / map, "Picked up" (pieces, weight, AWB numbers typed or
  scanned with the camera where the phone's browser supports it) or "Could not
  pick" with a reason.
- **Delivery**: call / map, to-pay cash reminder, "Delivered" (receiver,
  relation, POD photo from the camera, shrunk to about 1280 px before upload)
  or "Not delivered" with a reason. Missing POD photos can be added later.
- **No network**: the last work list stays on the phone and results (photos
  too) are saved there and sent in order when the network is back. Anything
  the office refuses is listed under "Saved on phone" to discard.
- A service worker (`public/sw.js`) keeps the app screens for offline opening;
  it never caches API data. The app needs HTTPS when deployed (camera, install).

## Phase 10b: field cash and day report

- **On the phone:** a to-pay delivery asks for the freight collected (prefilled with taxable + 18% GST) as cash or UPI; a pickup can record cash taken from a cash customer. Entries go through the same offline queue and carry a phone-made `clientRef`, so a re-send is saved once.
- **Aaj ka hisaab** (`/field/day`): the day's pickups, deliveries, cash, UPI, cash in hand, to-pay deliveries without a cash entry, and a "Hand over to office" button that bundles all cash in hand into one hand-over (`CHyymmdd###`).
- **Office** (`/field-cash`, Accounts menu, `accounts:view`): staff-wise pickups, deliveries, cash, UPI, handed over, received and still in hand; hand-overs to count (`accounts:update`): counted amount below the hand-over marks it SHORT and needs a remark; you can't confirm your own. CSV of entries with `accounts:export`.
- API: `POST /field/cash`, `DELETE /field/cash/:id` (until handed over), `GET /field/day`, `POST /field/handover`, `GET /field/cash-report`, `GET /field/cash-report/:userId/day`, `GET /field/cash-report.csv`, `POST /field/handovers/:id/receive`.

## Phase 11: prepaid wallet

- Switch on per customer (Accounts → Prepaid wallets, `accounts:update`) with a low-balance alert level.
- **Recharge** (`accounts:create`): adds to the balance and is also saved as an on-account receipt (`RC/...`), so the ledger, outstanding and Tally see the money. Cancelling that receipt takes the amount back out of the wallet.
- **Bookings:** for a wallet customer a normal (CREDIT) booking from staff, portal or bulk import becomes `WALLET` and is paid at booking (taxable + GST). Not enough balance = booking refused, unless the user has `accounts:credit_override`. Re-weigh / re-price charges or refunds the difference; cancel refunds it all. TO-PAY and CASH bookings are not touched. Wallet AWBs are still invoiced as usual for GST; allocate the recharge receipts against those invoices.
- **Corrections** (`accounts:update`) need a reason. Every change is a `WalletTxn` with the balance after it.
- **Alert:** `WALLET_LOW` when a debit takes the balance below the alert level (email on by default; SMS / WhatsApp texts ready, off until provider templates are approved).
- **Portal:** wallet card on the dashboard (red when low) and `/portal/wallet` statement with CSV.
- API: `GET /wallets`, `GET /wallets/:customerId`, `GET /wallets/:customerId/statement.csv`, `PUT /wallets/:customerId/settings`, `POST /wallets/:customerId/recharge`, `POST /wallets/:customerId/adjust`, `GET /portal/wallet`, `GET /portal/wallet/statement.csv`.

## Phase 11b: online wallet recharge (Razorpay)

- Portal → Wallet → **Add money**: the customer picks an amount and pays by UPI / card / net banking on the Razorpay screen. Once the payment signature checks out, the money is added to the wallet and an on-account receipt is made (same as an office recharge).
- The checkout answer and the Razorpay webhook (`POST /api/payments/razorpay/webhook`, events `payment.captured`, `payment.failed`) both credit; whichever comes first adds the money, the other does nothing. The webhook also checks the amount against the order.
- Keys only from env: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`. Start with `rzp_test_...` keys. Without keys online recharge is off; `PAYMENT_TEST_MODE=true` gives a fake gateway for trying the flow (never on a live server). Limits: `ONLINE_TOPUP_MIN` / `ONLINE_TOPUP_MAX`.
- Office: Accounts → Online payments lists every attempt (paid, failed, not finished) with order / payment ids.

## Phase 12: AWB control and customer billing settings

- **Hold / release** (`awb:hold`): `POST /shipments/:id/hold {reason}` and `/unhold`. A held AWB is not bagged, put on a DRS, booked with the carrier or invoiced. List filter `onHold=true|false`.
- **History**: `GET /shipments/:id/history` merges the audit trail and tracking events with user names. Cancel now stores `cancelReason`, `cancelledAt`, `cancelledById`.
- **Cancelled / deleted records report**: `GET /reports/deleted-records` (+ `.csv`) lists cancelled AWBs, invoices, receipts, notes, pickups, purchase bills, vendor payments and AWBs/bags taken out, with reason and user.
- **Customer billing settings** (`GET/PUT /customers/:id/billing-settings`, kept in `Customer.settings.billing`): invoice cycle (weekly / fortnightly / monthly), auto invoice, invoice series, aging limit in days, and what to do when the credit or aging limit is crossed (stop the booking, or book it on hold). Users with `accounts:credit_override` are not stopped.
- **Auto invoice**: an hourly job raises one invoice per customer per closed period (`AUTO_INVOICE_WORKER=false` turns it off, `AUTO_INVOICE_INTERVAL_MS` changes the interval). `POST /invoices/auto-run {today?}` runs it now.
- **Weekly outstanding email**: Monday 10:00 IST to customers with "email outstanding" on (template `OUTSTANDING_STATEMENT`, editable in Alerts).

## Phase 13: sales and purchase billing

- **Charge master** (`/charges`): every extra charge an AWB can carry (ODA, remote area, packing, DG, insurance, duty...). Basis fixed / per kg / % of freight, whether fuel surcharge applies, and whether GST applies (untick for duty and reimbursements). The seed loads ~30 common charges; "Add common charges" adds any missing ones.
- **Sales billing tab** on the AWB and on the new booking form (needs `awb.sales:edit`): manual freight or freight per kg, a different FSC % (0 = off), charges from the master, discount % (of freight) and discount amount, and **grand total → freight** reverse calculation (freight never goes below zero). The manual values are kept on the AWB and applied again when weight or service changes; "Back to contract rate" removes them. Locked once invoiced.
  - taxable = freight + FSC + GST charges − discount; charges outside GST are added after tax on the invoice, wallet, credit limit, to-pay amount and Tally (`nonTaxableLedger`, default "Reimbursement Charges").
  - Logic: `apps/api/src/rates/sales-billing.ts` (unit tests beside it).
- **Purchase billing tab** (needs `awb.vendor:view`, edit with `awb.vendor:edit`): rate card cost, the vendor's actual weight and charges, and profit on the AWB. Actual cost comes from manual entry, the **Vendor cost import** CSV (`/purchase/vendor-costs`) or a **vendor bill**: entering a bill sets the actual cost of each matched AWB, cancelling it puts the AWB back on the rate card.
- Reports: **AWB-wise profit** (loss only filter), **Weight difference** (vendor weight vs ours), **Purchase unbilled** (AWBs the vendor has not billed yet, by vendor). MIS and the AWB register use the actual cost when known.
- After upgrading: `npm run db:seed -- --sync-roles` (new `awb.sales:edit` permission and the charge master).

## Phase 14: weight rules (CFT contracts)

- **Weight rules** (`/weight-rules`) per customer and/or service (and DOX / NDOX): volumetric divisor (0 = no volumetric weight), round-up step, volumetric multiplier, volume weight discount %, half weight (actual + half of the extra volumetric), line-wise rounding (each box rounded, then added) and a minimum (ADD) weight. The most specific active rule wins; without one the service's divisor and rounding apply.
- Booking: **box count** per row (same-size boxes; pieces = total boxes), **consigner weight** and **ADD weight** (chargeable is never below them), and weights **typed by hand** (`awb.weight:manual`), kept when boxes change and cleared with "weightOverride: null".
- The AWB shows why it was charged on that weight (actual / volumetric / half weight / consigner / ADD / by hand) and highlights boxes whose volumetric weight is above their actual weight.
- Logic: `computeWeights` in `apps/api/src/rates/rate-engine.ts` (unit tests beside it).

## Phase 15: booking header fields and checks

- AWB header fields from ITD: company (defaults to the customer's billing company), salesman, PO no., project code, remarks, COD amount, insured value, commercial invoice no. / date, e-way bill no., MAWB and forwarding no. 2 / 3 (need `awb.vendor:edit`), pickup request / pickup time, extra alert emails.
- Checks: address lines max 60 characters; e-way bill (12 digits) needed for goods worth Rs 50,000 or more inside India; alert emails list format; pickup time moves into 9 AM to 7 PM, Monday to Saturday (India time).
- **Pincode master** (`/pincodes`, CSV import): city / state / hub autofill, ODA pincodes mark the AWB `isOda`, not-serviceable pincodes are refused.
- **Address book** (`/address-book`): saved shippers / consignees per customer with code, KYC (GSTIN, Aadhaar, PAN, passport, voter ID, EORI checked for format) and a KYC file (PDF / JPEG only). The booking can save its addresses with `saveShipperAs` / `saveConsigneeAs`; autosuggest via `GET /customers/:id/address-book?q=`.
- Customer info box for the booking form: `GET /customers/:id/booking-info` (contracts, weight rules, LUT / AD code / IEC / GST, credit and outstanding).
- Credit / aging limit can now also be set to **ask**: the booking returns 409 `CONFIRM_OVER_LIMIT` and goes through with `confirmOverLimit: true`.

## Phase 16: export checks and commercial invoice

- Export fields on the AWB: export type (commercial, sample, gift, personal, e-commerce, documents), CSB form, incoterm, reason for export, IGST paid; item HS code, unit, net weight, origin, IGST rate / amount.
- ITD checks at booking: declared value above USD/EUR 800, GBP 658, AED 2938, PKR 220,925 asks to confirm (409 `CONFIRM_VALUE`, send `confirmValue: true`); with an export type, CSB V needs IEC, AD code, GSTIN, a valid LUT or IGST paid (with IGST on every item) and 8-digit HS codes; e-commerce exports are one piece. Declared value is the items total when left empty.
- The customs entry starts from the booking (CSB form, commercial invoice no. / date, LUT or IGST, e-commerce).
- `GET /shipments/:id/commercial-invoice`: printable commercial / proforma invoice (button on the AWB page).


## Phase 17: AWB page tabs (documents, comments, POD, clone)

- **Documents**: upload invoice / packing list / KYC copy / photo / other (PDF, JPG, PNG up to 5 MB, type checked from the file bytes, max 20 per AWB). Each file can be shown to the customer or kept staff only. Uploader (or `awb:delete`) can remove; history keeps who added and removed what.
- **Comments**: internal notes (staff only) or notes shown to the customer. The customer portal shows shared documents and notes, and the customer can reply.
- **POD from the office**: `POST /shipments/:id/pod` (`drs:pod_upload`). On an undelivered AWB it needs "mark delivered", takes receiver name and delivery time (not in the future, not before booking) and adds the DELIVERED tracking event. On a delivered AWB it replaces the POD.
- **Clone with reason** (`POST /shipments/:id/clone`, `awb:create`): new AWB with the same customer, service, addresses, items, export and header details; forwarding / MAWB / e-way bill / commercial invoice numbers are not copied; price is worked out again; credit-limit checks apply. Both AWBs record the reason.
- **Track** button opens the public tracking page.
## Carriers

Every carrier is one class implementing `CarrierAdapter`
(`apps/api/src/carriers/types.ts`): `createShipment`, `track`, optional
`cancel`. Register it in `carriers/registry.ts`, set the vendor's
`carrierCode`, and put credentials in `.env` as `CARRIER_<PROFILE>_*` where
`<PROFILE>` is the service's credential profile. Credentials are never stored
in the database or code; every API call is logged with secrets masked.

| Adapter | Status |
| --- | --- |
| `hpl` - HPL Logistics | Flow done; endpoint paths and field names are a draft until HPL shares its API document |
| `skynet` - Skynet SkyLink | Same: needs Skynet's API document + test account |
| `stardoortodoor` - Star Door to Door | Same: needs their API document + test account |
| `manual` | Vendors without an API: forwarding number typed in, manual tracking |
| `mock` | Testing only (`CARRIER_MOCK_ENABLED=true`) |

## Planned next

Live deploy, and
data migration from the ITD panel.

## Phase 18: GST e-invoicing (IRN)

- **Settings per company** (`/einvoice/settings`): on/off, start date, auto-generate on save, 30-day rule (turnover 10 crore or more), company pincode and city.
- **Which documents**: tax invoices and credit / debit notes to customers with a GSTIN (B2B), and foreign customers (export, with or without IGST). Customers without GSTIN (B2C) are skipped.
- **IRP JSON v1.1** (`src/einvoice/irn-payload.ts`): courier SAC 996812, discount, non-taxable charges as other charges, notes refer to the original invoice. Checked before sending: GSTINs, 6-digit pincodes, document no. format (16 chars), totals, IGST vs CGST+SGST.
- **Generate / cancel**: from the invoice page, the register (bulk) or automatically on save. Cancel only within 24 hours with reason code and remark. An invoice or note with a live IRN cannot be cancelled in the books until its IRN is cancelled; after 24 hours issue a credit note.
- **Print**: QR code, IRN and ack no./date on the invoice.
- **Register** (`/einvoice`): every invoice and note in a period with its IRN state (pending, failed with reason, generated, cancelled, not needed).
- **Mode**: `EINVOICE_MODE=sandbox` (default) makes test IRNs locally and prints "SANDBOX IRN". `EINVOICE_MODE=gsp` is for the live IRP through a GSP; its login goes only in env (`EINVOICE_GSP_URL`, `EINVOICE_GSP_USER`, `EINVOICE_GSP_PASSWORD`, `EINVOICE_GSP_CLIENT_ID`, `EINVOICE_GSP_CLIENT_SECRET`). The GSP connector is written once the GSP and its API document are known.
- New permission `invoice:einvoice` (Manager, Billing). Run `npx tsx prisma/seed.ts --sync-roles` after deploy.

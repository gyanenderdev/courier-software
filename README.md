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

## Not in Phase 1 (planned)

Pickup requests and pickup sheet, DRS / POD, transfer and incoming manifests,
Excel import, customer portal, receipts / ledger / credit notes / vendor
reconciliation, reports, SMS / WhatsApp / email, customs (CSB / EDI), Tally,
credit-limit enforcement, and data migration from the ITD panel.

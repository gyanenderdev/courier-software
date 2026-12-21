/**
 * ITD booking header fields and checks: company, salesman, e-way bill, alert
 * emails, 60-character address lines, pickup time window, pincode master
 * (ODA / not serviceable), address book with KYC, customer info box and the
 * "ask before booking over the limit" setting.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('booking fields and checks (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  let clerk: string;
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = (extra: Record<string, unknown>, token?: string) =>
    h.api('post', '/shipments', token).send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1, ...extra });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.company = companies.body[0].id;
    const c = await h.userWithRole('Data Entry', 'fields.clerk@test.local');
    clerk = c.token;
    ids.clerkId = c.id;
    ids.salesman = (await h.userWithRole('Sales', 'fields.sales@test.local')).id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('saves header fields with the customer company by default', async () => {
    const r = await book({
      salesmanId: ids.salesman, poNumber: 'PO-77', projectCode: 'PRJ-1', remarks: 'Fragile', codAmount: 0, insuredValue: 5000,
      commercialInvoiceNo: 'INV/9', commercialInvoiceDate: '2026-12-19', alertEmails: 'A@x.com; b@y.in, a@x.com',
    });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ companyId: ids.company, salesmanId: ids.salesman, poNumber: 'PO-77', remarks: 'Fragile', alertEmails: 'a@x.com, b@y.in', insuredValue: '5000' });
    expect((await book({ alertEmails: 'a@x.com, nope' })).status).toBe(400);
    expect((await book({ salesmanId: 'nope' })).status).toBe(400);
  });

  it('forwarding / MAWB numbers need vendor rights', async () => {
    expect((await book({ mawbNo: '176-12345675' }, clerk)).status).toBe(403);
    expect((await book({ mawbNo: '176-12345675', forwardingNo2: 'X2' })).body).toMatchObject({ mawbNo: '176-12345675', forwardingNo2: 'X2' });
  });

  it('address lines are limited to 60 characters', async () => {
    const r = await book({ consignee: { ...consignee, line1: 'x'.repeat(61) } });
    expect(r.status).toBe(400);
    expect(JSON.stringify(r.body)).toMatch(/60 characters/);
  });

  it('domestic goods of Rs 50,000 or more need a 12-digit e-way bill', async () => {
    const dom = { ...consignee, country: 'IN', city: 'Mumbai', pincode: '400001', phone: '9888888888' };
    const no = await book({ consignee: dom, declaredValue: 60000 });
    expect(no.status).toBe(400);
    expect(no.body.message).toMatch(/E-way bill/);
    expect((await book({ consignee: dom, declaredValue: 60000, ewayBillNo: '1234' })).status).toBe(400);
    // past the e-way bill check (the demo data has no domestic rate, so it stops at the rate)
    const ok = await book({ consignee: dom, declaredValue: 60000, ewayBillNo: '123456789012' });
    expect(ok.body.message).not.toMatch(/E-way/);
    expect((await book({ consignee: dom, declaredValue: 1000 })).body.message).not.toMatch(/E-way/);
  });

  it('pickup time after 7 PM moves to 9 AM next working day', async () => {
    const r = await book({ pickupAt: '2026-12-21T20:15:00+05:30' });
    expect(new Date(r.body.pickupAt).toISOString()).toBe(new Date('2026-12-22T09:00:00+05:30').toISOString());
  });

  it('pincode master: lookup, CSV import, ODA flag and not serviceable', async () => {
    const imp = await h.api('post', '/pincodes/import').send({ csv: 'pincode,city,state,hub,oda,serviceable,country\n400001,Mumbai,Maharashtra,BOM,no,yes,IN\n2000,Sydney,NSW,,yes,yes,AU\nbad,,,,,,' });
    expect(imp.status).toBe(201);
    expect(imp.body).toMatchObject({ rows: 3, saved: 2 });
    await h.api('put', '/pincodes').send({ country: 'AU', pincode: '2000', city: 'Sydney', state: 'NSW', oda: true });
    await h.api('put', '/pincodes').send({ country: 'AU', pincode: '0872', city: 'Alice Springs', serviceable: false });
    expect((await h.api('get', '/pincodes/IN/400001', clerk)).body).toMatchObject({ city: 'Mumbai', hubCode: 'BOM', oda: false });
    expect((await h.api('get', '/pincodes/IN/999999')).body).toEqual({ found: false });
    expect((await h.api('post', '/pincodes/import', clerk).send({ csv: 'pincode,city\n1,a' })).status).toBe(403);

    const oda = await book({});
    expect(oda.body.isOda).toBe(true);
    const no = await book({ consignee: { ...consignee, city: 'Alice Springs', pincode: '0872' } });
    expect(no.status).toBe(400);
    expect(no.body.message).toMatch(/not serviceable/);
  });

  it('address book with KYC checks, autosuggest and save from booking', async () => {
    const bad = await h.api('post', `/customers/${ids.customer}/address-book`).send({ ...consignee, kind: 'CONSIGNEE', code: 'js1', kycType: 'PAN', kycNumber: '123' });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/PAN/);
    const ok = await h.api('post', `/customers/${ids.customer}/address-book`).send({ ...consignee, kind: 'CONSIGNEE', code: 'js1', kycType: 'PAN', kycNumber: 'abcde1234f' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body).toMatchObject({ code: 'JS1', kycNumber: 'ABCDE1234F' });
    expect((await h.api('post', `/customers/${ids.customer}/address-book`).send({ ...consignee, kind: 'CONSIGNEE', code: 'JS1' })).status).toBe(400);

    await book({ saveShipperAs: 'ravi', saveConsigneeAs: 'js1' });
    const list = await h.api('get', `/customers/${ids.customer}/address-book?kind=CONSIGNEE&q=john`, clerk);
    expect(list.body[0]).toMatchObject({ code: 'JS1', useCount: 1 });
    const sh = await h.api('get', `/customers/${ids.customer}/address-book?kind=SHIPPER&q=RAVI`);
    expect(sh.body[0]).toMatchObject({ code: 'RAVI', name: 'Ravi' });

    // KYC file: PDF / JPEG only
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
    const up = await h.api('post', `/address-book/${ok.body.id}/kyc-file`).attach('file', png, 'kyc.png');
    expect(up.status).toBe(400);
    const pdf = Buffer.from('%PDF-1.4\n%test\n');
    const up2 = await h.api('post', `/address-book/${ok.body.id}/kyc-file`).attach('file', pdf, 'kyc.pdf');
    expect(up2.status, JSON.stringify(up2.body)).toBe(201);
    expect(up2.body.kycFile).toMatch(/^kyc\//);
  });

  it('customer info box for the booking form', async () => {
    const r = await h.api('get', `/customers/${ids.customer}/booking-info`, clerk);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ code: 'C0001', limitAction: 'BLOCK', lutExpired: false });
    expect(Array.isArray(r.body.contracts)).toBe(true);
  });

  it('customers set to "ask" get a confirm step when over the credit limit', async () => {
    await h.api('patch', `/customers/${ids.customer}`).send({ creditLimit: 1 });
    await h.api('put', `/customers/${ids.customer}/billing-settings`).send({ limitAction: 'CONFIRM' });
    const ask = await book({}, clerk);
    expect(ask.status).toBe(409);
    expect(ask.body).toMatchObject({ code: 'CONFIRM_OVER_LIMIT' });
    const yes = await book({ confirmOverLimit: true }, clerk);
    expect(yes.status, JSON.stringify(yes.body)).toBe(201);
    expect(yes.body.onHold).toBe(false);
    await h.api('patch', `/customers/${ids.customer}`).send({ creditLimit: 0 });
  });
});

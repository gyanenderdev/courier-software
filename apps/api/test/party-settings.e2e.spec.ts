/** Big ITD forms: customer sections, service and vendor settings, and the booking rules they switch on. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('Customer / service / vendor settings (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = (extra: Record<string, unknown> = {}) =>
    h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 2, contents: 'Shirts', ...extra });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const c = await h.api('post', '/customers').send({ code: 'PSET1', name: 'Settings Test Pvt Ltd', state: 'Delhi' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    ids.customer = c.body.id;
    const [services, vendors, staff] = await Promise.all([h.api('get', '/services'), h.api('get', '/vendors'), h.api('get', '/staff')]);
    const svc = services.body.find((s: any) => s.code === 'MOCK-EXP');
    ids.service = svc.id;
    ids.vendor = vendors.body.find((v: any) => v.code === 'MOCK').id;
    ids.staff = staff.body[0].id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('saves the customer main fields and sections and filters the list by them', async () => {
    const m = await h.api('put', `/customers/${ids.customer}/form/main`).send({ accountCode: 'AC-77', customerType: 'CORPORATE', salesmanId: ids.staff, currency: 'inr' });
    expect(m.status, JSON.stringify(m.body)).toBe(200);
    expect(m.body.main).toMatchObject({ accountCode: 'AC-77', customerType: 'CORPORATE', currency: 'INR' });
    expect((await h.api('put', `/customers/${ids.customer}/form/main`).send({ parentCustomerId: ids.customer })).status).toBe(400);
    const p = await h.api('put', `/customers/${ids.customer}/form/profile`).send({ billingEmail: 'bills@x.test, acc@x.test', misEmail: 'mis@x.test', tdsPercent: 2, instructions: 'Call before pickup' });
    expect(p.status, JSON.stringify(p.body)).toBe(200);
    expect((await h.api('put', `/customers/${ids.customer}/form/profile`).send({ billingEmail: 'not an email' })).status).toBe(400);
    expect((await h.api('put', `/customers/${ids.customer}/form/nope`).send({})).status).toBe(404);
    const list = await h.api('get', '/customers?accountCode=AC-77');
    expect(list.body.items.map((x: any) => x.code)).toEqual(['PSET1']);
    expect((await h.api('get', `/customers?salesmanId=${ids.staff}`)).body.items.some((x: any) => x.code === 'PSET1')).toBe(true);
  });

  it('customer booking rules apply, and salesman 1 goes on the AWB', async () => {
    await h.api('put', `/customers/${ids.customer}/form/booking`).send({ requireReferenceNo: true, maxDeclaredValue: 1000 });
    const noRef = await book();
    expect(noRef.status).toBe(400);
    expect(noRef.body.message).toContain('Reference no.');
    const ok = await book({ referenceNo: 'ORD-1', declaredValue: 500 });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.salesmanId).toBe(ids.staff);
    expect((await book({ referenceNo: 'ORD-2', declaredValue: 5000 })).status).toBe(400);
    await h.api('put', `/customers/${ids.customer}/form/booking`).send({ allowedServiceIds: [ids.service] });
    expect((await book()).status).toBe(201);
    await h.api('put', `/customers/${ids.customer}/form/booking`).send({});
  });

  it('service settings: per-AWB weight limits and blocked words', async () => {
    const r = await h.api('put', `/services/${ids.service}/settings`).send({ maxActualWtPerAwb: 50, blockDescription: 'battery, perfume', cutoffTime: '18:30', trackingUrl: 'https://track.example.com/{awb}' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await h.api('get', `/services/${ids.service}/settings`)).body.cutoffTime).toBe('18:30');
    expect((await book({ actualWeight: 60 })).status).toBe(400);
    const bad = await book({ contents: 'Lithium Battery pack' });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain('battery');
    expect((await h.api('put', `/services/${ids.service}/settings`).send({ minActualWtPerAwb: 10, maxActualWtPerAwb: 5 })).status).toBe(400);
    expect((await h.api('put', `/services/${ids.service}/settings`).send({ cutoffTime: '25:00' })).status).toBe(400);
    await h.api('put', `/services/${ids.service}/settings`).send({});
    expect((await book({ actualWeight: 60 })).status).toBe(201);
  });

  it('vendor settings are saved and validated', async () => {
    const r = await h.api('put', `/vendors/${ids.vendor}/settings`).send({ email: 'ops@vendor.test', tdsPercent: 1, bankName: 'HDFC', bankIfsc: 'HDFC0000001', preAlertEmail: 'a@v.test,b@v.test' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect((await h.api('get', `/vendors/${ids.vendor}/settings`)).body).toMatchObject({ email: 'ops@vendor.test', bankName: 'HDFC' });
    expect((await h.api('put', `/vendors/${ids.vendor}/settings`).send({ tdsPercent: 140 })).status).toBe(400);
  });

  it('portal switches close booking, pickups, spot rates and invoices; show rates off hides prices', async () => {
    await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Switch Portal', email: 'switch.portal@test.local', password: 'portal-pass-123' });
    const token = await h.login('switch.portal@test.local', 'portal-pass-123');
    const me0 = await h.api('get', '/portal/me', token);
    expect(me0.body.features).toMatchObject({ allowBooking: true, showRates: true });
    const off = await h.api('put', `/customers/${ids.customer}/form/portal`).send({ allowBooking: false, allowPickupRequest: false, allowSpotRate: false, showInvoices: false, showRates: false });
    expect(off.status, JSON.stringify(off.body)).toBe(200);
    expect((await h.api('get', '/portal/me', token)).body.features.allowBooking).toBe(false);
    expect((await h.api('post', '/portal/shipments', token).send({ serviceId: ids.service, shipper, consignee, actualWeight: 2 })).status).toBe(403);
    expect((await h.api('post', '/portal/pickups', token).send({ pickupDate: new Date().toISOString().slice(0, 10), contactName: 'A', phone: '9999999999', address: { line1: 'Okhla', city: 'Delhi' } })).status).toBe(403);
    expect((await h.api('post', '/portal/spot-rates', token).send({ destCountry: 'US', pieces: 1, actualWeight: 5 })).status).toBe(403);
    expect((await h.api('get', '/portal/invoices', token)).status).toBe(403);
    const q = await h.api('post', '/portal/quote', token).send({ destCountry: 'AU', docType: 'NDOX', boxes: [{ length: 10, breadth: 10, height: 10, weight: 2 }] });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    for (const x of q.body) expect(x.sale).toBeNull();
    await h.api('put', `/customers/${ids.customer}/form/portal`).send({});
    expect((await h.api('get', '/portal/invoices', token)).status).toBe(200);
  });
});

/**
 * Phase 5 customer portal: staff create a portal login; the customer books,
 * tracks, requests pickups, sees invoices + ledger and raises complaints,
 * and can never see another customer's data, purchase costs or staff routes.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); // IST date

run('customer portal (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  let token: string;
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', country: 'AU' };
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', country: 'IN' };

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.series = companies.body[0].series[0].id;
    // A second customer whose data must stay invisible.
    const other = await h.api('post', '/customers').send({ code: 'C0002', name: 'Other Co', billingCompanyId: companies.body[0].id });
    ids.other = other.body.id;
    const os = await h.api('post', '/shipments').send({ customerId: ids.other, serviceId: ids.service, shipper, consignee, actualWeight: 1 });
    ids.otherAwb = os.body.awbNo;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('staff create a portal login for a customer', async () => {
    const u = await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Rahul (Demo Exports)', email: 'Rahul@Demo.test', password: 'portal-pass-123' });
    expect(u.status).toBe(201);
    expect(u.body.email).toBe('rahul@demo.test');
    ids.portalUser = u.body.id;
    token = await h.login('rahul@demo.test', 'portal-pass-123');
    const list = await h.api('get', `/customers/${ids.customer}/portal-users`);
    expect(list.body).toHaveLength(1);
  });

  it('keeps staff routes closed to the portal login', async () => {
    for (const path of ['/shipments', '/customers', '/invoices', '/tickets', `/accounts/customers/${ids.customer}/ledger`, '/staff']) {
      expect((await h.api('get', path, token)).status, path).toBe(403);
    }
    // ...and the portal closed to staff.
    expect((await h.api('get', '/portal/me')).status).toBe(403);
  });

  it('quotes and books on the customer account; no purchase cost or vendor in the answer', async () => {
    const services = await h.api('get', '/portal/services', token);
    expect(services.body.map((s: any) => s.code)).toContain('MOCK-EXP');
    const q = await h.api('post', '/portal/quote', token).send({ destCountry: 'au', actualWeight: 2 });
    expect(q.status).toBe(201);
    expect(q.body[0].sale.taxableAmount).toBeTruthy();
    expect(JSON.stringify(q.body)).not.toContain('purchase');

    // customerId in the body is ignored: it always books for the logged-in customer.
    const b = await h.api('post', '/portal/shipments', token).send({ customerId: ids.other, serviceId: ids.service, shipper, consignee, actualWeight: 2, contents: 'Shirts' });
    expect(b.status).toBe(201);
    expect(b.body.awbNo).toMatch(/^CC/);
    expect(b.body.paymentMode).toBe('CREDIT');
    expect(b.body).not.toHaveProperty('purchaseAmount');
    expect(b.body).not.toHaveProperty('forwardingNo');
    ids.awb = b.body.awbNo;
    const staffView = await h.api('get', `/shipments/${ids.awb}`);
    expect(staffView.body.customer.id).toBe(ids.customer);
    expect(staffView.body.events[0].createdById).toBe(ids.portalUser);

    expect((await h.api('post', '/portal/shipments', token).send({ serviceId: ids.service, shipper, consignee })).status).toBe(400);
  });

  it("lists and tracks only the customer's own AWBs", async () => {
    const list = await h.api('get', '/portal/shipments', token);
    expect(list.body.items.map((s: any) => s.awbNo)).toContain(ids.awb);
    expect(list.body.items.map((s: any) => s.awbNo)).not.toContain(ids.otherAwb);
    expect((await h.api('get', `/portal/shipments/${ids.otherAwb}`, token)).status).toBe(404);
    expect((await h.api('get', `/portal/shipments/${ids.otherAwb}/label`, token)).status).toBe(404);
    const one = await h.api('get', `/portal/shipments/${ids.awb.toLowerCase()}`, token);
    expect(one.body.events[0].code).toBe('BOOKED');
  });

  it('cancels only while still BOOKED', async () => {
    const extra = await h.api('post', '/portal/shipments', token).send({ serviceId: ids.service, shipper, consignee, actualWeight: 1 });
    const c = await h.api('post', `/portal/shipments/${extra.body.awbNo}/cancel`, token);
    expect(c.body.status).toBe('CANCELLED');
    await h.api('post', '/shipments/inscan').send({ awbNo: ids.awb });
    expect((await h.api('post', `/portal/shipments/${ids.awb}/cancel`, token)).status).toBe(400);
  });

  it('requests a pickup at the default hub', async () => {
    const p = await h.api('post', '/portal/pickups', token).send({ contactName: 'Ravi', phone: '9999999999', address: { line1: 'Okhla', city: 'New Delhi' }, pickupDate: today(), pieces: 2 });
    expect(p.status).toBe(201);
    expect(p.body.customerId).toBe(ids.customer);
    expect((await h.api('get', '/portal/pickups', token)).body).toHaveLength(1);
  });

  it('shows invoices with what is still due, the printable invoice and the ledger', async () => {
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, from: today(), to: today(), seriesId: ids.series });
    expect(inv.status).toBe(201);
    await h.api('post', '/receipts').send({ customerId: ids.customer, receiptDate: today(), amount: 100, mode: 'UPI', allocations: [{ invoiceId: inv.body.id, amount: 100 }] });
    const otherInv = await h.api('post', '/invoices').send({ customerId: ids.other, from: today(), to: today(), seriesId: ids.series });

    const list = await h.api('get', '/portal/invoices', token);
    expect(list.body).toHaveLength(1);
    expect(Number(list.body[0].outstanding)).toBeCloseTo(Number(inv.body.total) - 100, 2);
    expect((await h.api('get', `/portal/invoices/${inv.body.id}/print`, token)).text).toContain(inv.body.invoiceNo);
    expect((await h.api('get', `/portal/invoices/${otherInv.body.id}/print`, token)).status).toBe(404);

    const l = await h.api('get', '/portal/ledger', token);
    expect(l.body.rows.map((r: any) => r.type)).toEqual(['INVOICE', 'RECEIPT']);
    const me = await h.api('get', '/portal/me', token);
    expect(me.body.customer.code).toBe('C0001');
    expect(Number(me.body.account.balance)).toBeCloseTo(Number(inv.body.total) - 100, 2);
    expect(me.body.pendingPickups).toBe(1);
  });

  it('raises a complaint, sees replies but not internal notes', async () => {
    const t = await h.api('post', '/portal/tickets', token).send({ awbNo: ids.awb, category: 'DELAY', subject: 'Where is my parcel?' });
    expect(t.status).toBe(201);
    expect(t.body.contactEmail).toBe('rahul@demo.test');
    expect((await h.api('post', '/portal/tickets', token).send({ awbNo: ids.otherAwb, category: 'DELAY', subject: 'not mine' })).status).toBe(400);

    await h.api('post', `/tickets/${t.body.id}/comments`).send({ body: 'Carrier says customs hold', internal: true });
    await h.api('post', `/tickets/${t.body.id}/comments`).send({ body: 'We are checking with the carrier.' });
    await h.api('patch', `/tickets/${t.body.id}`).send({ status: 'WAITING_CUSTOMER' });

    const seen = await h.api('get', `/portal/tickets/${t.body.id}`, token);
    const bodies = seen.body.comments.map((c: any) => c.body);
    expect(bodies).toContain('We are checking with the carrier.');
    expect(bodies).not.toContain('Carrier says customs hold');
    expect(seen.body).not.toHaveProperty('assignedTo');

    const reply = await h.api('post', `/portal/tickets/${t.body.id}/comments`, token).send({ body: 'Invoice copy attached by mail' });
    expect(reply.body.status).toBe('IN_PROGRESS'); // customer answered
    expect((await h.api('get', '/portal/tickets', token)).body).toHaveLength(1);
  });

  it('a disabled portal login is locked out', async () => {
    expect((await h.api('patch', `/customers/${ids.customer}/portal-users/${ids.portalUser}`).send({ active: false })).status).toBe(200);
    expect((await h.api('get', '/portal/me', token)).status).toBe(401);
  });
});

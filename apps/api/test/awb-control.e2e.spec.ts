/**
 * AWB control: office hold / release, history, cancel with reason, deleted
 * records report; customer billing settings: hold or block on credit / aging
 * limit, auto invoice by cycle.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); // IST date

run('AWB control and billing settings (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  let clerk: string;
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = (token?: string) => h.api('post', '/shipments', token).send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1 });
  const settings = (b: Record<string, unknown>) => h.api('put', `/customers/${ids.customer}/billing-settings`).send(b);
  const preview = async () => (await h.api('post', '/invoices/preview').send({ customerId: ids.customer, from: today(), to: today() })).body.shipments.map((s: any) => s.awbNo) as string[];

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.series = companies.body[0].series[0].id;
    ids.hub = (await h.api('get', '/hubs')).body[0].id;
    clerk = (await h.userWithRole('Data Entry', 'awbctl.clerk@test.local')).token;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('holds an AWB with a reason, keeps it out of bags and invoices, then releases it', async () => {
    const s = (await book()).body;
    ids.awb = s.id;
    expect((await h.api('post', `/shipments/${s.id}/hold`, clerk).send({ reason: 'KYC pending' })).status).toBe(403);
    const held = await h.api('post', `/shipments/${s.id}/hold`).send({ reason: 'KYC pending' });
    expect(held.status, JSON.stringify(held.body)).toBe(201);
    expect(held.body).toMatchObject({ onHold: true, holdReason: 'KYC pending' });
    expect((await h.api('post', `/shipments/${s.id}/hold`).send({ reason: 'again' })).status).toBe(400);

    const list = await h.api('get', '/shipments?onHold=true');
    expect(list.body.items.map((x: any) => x.awbNo)).toContain(s.awbNo);
    expect(await preview()).not.toContain(s.awbNo);

    expect((await h.api('post', '/shipments/inscan').send({ awbNo: s.awbNo })).status).toBe(201);
    const bag = await h.api('post', '/bags').send({ hubId: ids.hub, destination: 'SYD' });
    const scan = await h.api('post', `/bags/${bag.body.id}/scan`).send({ awbNo: s.awbNo });
    expect(scan.status).toBe(400);
    expect(scan.body.message).toMatch(/hold/i);

    const rel = await h.api('post', `/shipments/${s.id}/unhold`).send({ reason: 'KYC received' });
    expect(rel.status, JSON.stringify(rel.body)).toBe(201);
    expect(rel.body.onHold).toBe(false);
    expect((await h.api('post', `/bags/${bag.body.id}/scan`).send({ awbNo: s.awbNo })).status).toBe(201);
    expect(await preview()).toContain(s.awbNo);
  });

  it('shows the AWB history with who held and released it', async () => {
    const r = await h.api('get', `/shipments/${ids.awb}/history`);
    expect(r.status).toBe(200);
    const actions = r.body.rows.map((x: any) => x.action);
    expect(actions).toEqual(expect.arrayContaining(['hold', 'unhold', 'HOLD', 'RELEASED']));
    expect(r.body.rows.find((x: any) => x.action === 'hold').by).toBeTruthy();
  });

  it('books on hold instead of blocking when the customer is set to HOLD', async () => {
    expect((await h.api('patch', `/customers/${ids.customer}`).send({ creditLimit: 100 })).status).toBe(200);
    const blocked = await book(clerk);
    expect(blocked.status).toBe(400);
    expect(blocked.body.message).toContain('Credit limit');

    const s = await settings({ limitAction: 'HOLD' });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body).toMatchObject({ limitAction: 'HOLD', invoiceCycle: 'NONE', autoInvoice: false });
    const held = await book(clerk);
    expect(held.status, JSON.stringify(held.body)).toBe(201);
    expect(held.body.onHold).toBe(true);
    expect(held.body.holdReason).toContain('Credit limit');
    expect((await h.api('post', `/shipments/${held.body.id}/carrier-book`).send({})).status).toBe(400);
    await h.api('post', `/shipments/${held.body.id}/cancel`).send({ reason: 'Customer did not pay' });
    expect((await h.api('patch', `/customers/${ids.customer}`).send({ creditLimit: 0 })).status).toBe(200);
  });

  it('stops bookings when an unpaid invoice is older than the aging limit', async () => {
    const old = new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 10);
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, from: today(), to: today(), seriesId: ids.series, invoiceDate: old });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    expect((await settings({ agingLimitDays: 30, limitAction: 'BLOCK' })).status).toBe(200);
    const r = await book(clerk);
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/Unpaid invoice 4\d days old/);
    expect((await book()).status).toBe(201); // admin has credit override
    expect((await settings({ agingLimitDays: 0 })).status).toBe(200);
    expect((await book(clerk)).status).toBe(201);
  });

  it('raises auto invoices once per closed period', async () => {
    expect((await settings({ autoInvoice: true })).status).toBe(400); // needs a cycle
    const s = await settings({ autoInvoice: true, invoiceCycle: 'MONTHLY' });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    const d = new Date();
    const nextMonth = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 3)).toISOString().slice(0, 10);
    const r = await h.api('post', '/invoices/auto-run').send({ today: nextMonth });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const mine = r.body.results.find((x: any) => x.invoiceNo);
    expect(mine, JSON.stringify(r.body)).toBeTruthy();
    const inv = await h.api('get', `/invoices/${encodeURIComponent(mine.invoiceNo)}`);
    expect(inv.body.shipments.length).toBeGreaterThan(0);
    expect((await h.api('post', '/invoices/auto-run').send({ today: nextMonth })).body.results).toEqual([]);
    expect((await h.api('get', `/customers/${ids.customer}/billing-settings`)).body.lastAutoPeriod).toBeTruthy();
    await settings({ autoInvoice: false, invoiceCycle: 'NONE' });
  });

  it('lists cancelled records with reason and who did it', async () => {
    const s = (await book()).body;
    expect((await h.api('post', `/shipments/${s.id}/cancel`).send({ reason: 'Duplicate booking' })).status).toBe(201);
    const got = (await h.api('get', `/shipments/${s.id}`)).body;
    expect(got).toMatchObject({ status: 'CANCELLED', cancelReason: 'Duplicate booking' });
    const r = await h.api('get', `/reports/deleted-records?from=${today()}&to=${today()}`);
    expect(r.status).toBe(200);
    expect(r.body.rows).toEqual(expect.arrayContaining([expect.objectContaining({ type: 'AWB', number: s.awbNo, reason: 'Duplicate booking', action: 'Cancelled' })]));
    const csv = await h.api('get', '/reports/deleted-records.csv');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain(s.awbNo);
  });
});

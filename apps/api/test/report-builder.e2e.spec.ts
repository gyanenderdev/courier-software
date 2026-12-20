/** Report builder (ITD Report Master): save, run, export, roles, portal. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

run('Report builder (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  let customers: any[];
  let rep: any;

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    customers = (await h.api('get', '/customers')).body.items;
    const svc = (await h.api('get', '/services')).body.find((s: any) => s.code === 'MOCK-EXP');
    const base = {
      serviceId: svc.id, contents: 'Shirts',
      shipper: { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' },
      consignee: { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' },
      boxes: [{ length: 30, breadth: 20, height: 10, weight: 2 }],
    };
    for (const c of [customers[0], customers[0], customers[1] ?? customers[0]]) {
      const r = await h.api('post', '/shipments').send({ ...base, customerId: c.id });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
    }
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('lists columns and filters, hiding cost columns without permission', async () => {
    const all = await h.api('get', '/report-builder/catalog');
    expect(all.body.columns.length).toBeGreaterThan(60);
    expect(all.body.columns.some((c: any) => c.key === 'vendorCost')).toBe(true);
    const ops = await h.userWithRole('Data Entry', 'rb.ops@test.local');
    expect((await h.api('get', '/report-builder/catalog', ops.token)).status).toBe(403); // no reports:view
  });

  it('saves a report, validates it and runs it with totals', async () => {
    const bad = await h.api('post', '/report-builder/reports').send({ name: 'Bad', columns: ['awbNo', 'nope'] });
    expect(bad.status).toBe(400);
    const r = await h.api('post', '/report-builder/reports').send({ name: 'Unbilled AWBs', columns: ['awbNo', 'customerCode', 'chargeableWeight', 'taxableAmount', 'vendorCost'], filters: { unbilled: true } });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    rep = r.body;
    expect((await h.api('post', '/report-builder/reports').send({ name: 'Unbilled AWBs', columns: ['awbNo'] })).status).toBe(400);

    const out = await h.api('get', `/report-builder/reports/${rep.id}/run?from=${today()}&to=${today()}`);
    expect(out.status, JSON.stringify(out.body)).toBe(200);
    expect(out.body.columns.map((c: any) => c.key)).toEqual(['awbNo', 'customerCode', 'chargeableWeight', 'taxableAmount', 'vendorCost']);
    expect(out.body.total).toBeGreaterThanOrEqual(3);
    expect(out.body.totals[2]).toBeGreaterThan(0);
    const one = await h.api('get', `/report-builder/reports/${rep.id}/run?from=${today()}&to=${today()}&customerId=${customers[0].id}`);
    expect(one.body.rows.every((x: any[]) => x[1] === customers[0].code)).toBe(true);

    const csv = await h.api('get', `/report-builder/reports/${rep.id}/run.csv?from=${today()}&to=${today()}`);
    expect(csv.status).toBe(200);
    expect(csv.text.split('\n')[0]).toContain('"AWB number","Customer code"');
  });

  it('limits who can run a report by role', async () => {
    const sales = await h.userWithRole('Sales', 'rb.sales@test.local');
    expect((await h.api('get', '/report-builder/reports', sales.token)).body.map((r: any) => r.name)).toContain('Unbilled AWBs');
    // Sales has no awb.vendor:view: the cost column is dropped.
    const out = await h.api('get', `/report-builder/reports/${rep.id}/run?from=${today()}&to=${today()}`, sales.token);
    expect(out.body.columns.map((c: any) => c.key)).not.toContain('vendorCost');
    await h.api('patch', `/report-builder/reports/${rep.id}`).send({ name: 'Unbilled AWBs', columns: ['awbNo', 'customerCode', 'chargeableWeight', 'taxableAmount', 'vendorCost'], filters: { unbilled: true }, roles: ['Billing'] });
    expect((await h.api('get', '/report-builder/reports', sales.token)).body).toHaveLength(0);
    expect((await h.api('get', `/report-builder/reports/${rep.id}/run?from=${today()}&to=${today()}`, sales.token)).status).toBe(403);
  });

  it('runs portal reports for the customer only, without cost columns', async () => {
    const withCost = await h.api('post', '/report-builder/reports').send({ name: 'Portal bad', columns: ['awbNo', 'vendorCost'], portal: true });
    expect(withCost.status).toBe(400);
    const p = await h.api('post', '/report-builder/reports').send({ name: 'My bookings', columns: ['awbNo', 'customerCode', 'consigneeName', 'status'], portal: true });
    expect(p.status).toBe(201);
    await h.api('post', `/customers/${customers[0].id}/portal-users`).send({ name: 'RB portal', email: 'rb@portal.test', password: 'portal-pass-123' });
    const tok = await h.login('rb@portal.test', 'portal-pass-123');
    const list = await h.api('get', '/portal/reports', tok);
    expect(list.body.map((r: any) => r.name)).toEqual(['My bookings']);
    const out = await h.api('get', `/portal/reports/${p.body.id}/run?from=${today()}&to=${today()}&customerId=${customers[1]?.id ?? ''}`, tok);
    expect(out.status).toBe(200);
    expect(out.body.rows.length).toBeGreaterThan(0);
    expect(out.body.rows.every((x: any[]) => x[1] === customers[0].code)).toBe(true);
    expect((await h.api('get', `/portal/reports/${rep.id}/run?from=${today()}&to=${today()}`, tok)).status).toBe(403);
  });
});

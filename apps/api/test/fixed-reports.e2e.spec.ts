/** Fixed reports pack (ITD Report menu): every report runs, key numbers are right, CSV + permissions. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);

run('Fixed reports (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const ships: any[] = [];
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.series = companies.body[0].series[0].id;
    for (const w of [2, 3, 4]) {
      const r = await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: w, contents: 'Shirts' });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      ships.push(r.body);
    }
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  const q = (extra = '') => `from=${today()}&to=${today()}${extra}`;

  it('lists the reports and every one of them runs', async () => {
    const list = await h.api('get', '/fixed-reports');
    expect(list.status).toBe(200);
    expect(list.body.length).toBeGreaterThanOrEqual(20);
    for (const r of list.body) {
      const year = today().slice(0, 4);
      const out = await h.api('get', `/fixed-reports/${r.key}?${q(`&year=${year}`)}`);
      expect(out.status, `${r.key}: ${JSON.stringify(out.body)}`).toBe(200);
      expect(out.body.columns.length, r.key).toBeGreaterThan(0);
      for (const row of out.body.rows) expect(row.length, r.key).toBe(out.body.columns.length);
    }
    expect((await h.api('get', '/fixed-reports/nope')).status).toBe(404);
  });

  it('unbilled, on hold and comments reports pick the right AWBs', async () => {
    const unb = await h.api('get', `/fixed-reports/unbilled?${q()}`);
    const awbCol = unb.body.columns.findIndex((c: any) => c.label === 'AWB');
    for (const s of ships) expect(unb.body.rows.some((r: any[]) => r[awbCol] === s.awbNo)).toBe(true);
    expect(unb.body.totals[unb.body.columns.findIndex((c: any) => c.label === 'Chg. wt')]).toBeGreaterThan(0);

    await h.api('post', `/shipments/${ships[0].id}/hold`).send({ reason: 'KYC pending' });
    const hold = await h.api('get', `/fixed-reports/on-hold?${q()}`);
    expect(hold.body.rows.find((r: any[]) => r[0] === ships[0].awbNo)?.[5]).toBe('KYC pending');

    await h.api('post', `/shipments/${ships[1].id}/comments`).send({ text: 'Call consignee' });
    const com = await h.api('get', `/fixed-reports/awb-comments?${q()}`);
    expect(com.body.rows.some((r: any[]) => r[0] === ships[1].awbNo && r[4] === 'Call consignee')).toBe(true);
  });

  it('records weight and total changes on AWB edit', async () => {
    const before = ships[2];
    const r = await h.api('patch', `/shipments/${before.id}`).send({ actualWeight: 9 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const w = await h.api('get', `/fixed-reports/weight-history?${q()}`);
    const row = w.body.rows.find((x: any[]) => x[0] === before.awbNo);
    expect(row).toBeTruthy();
    expect(row[4]).toBe(9);
    const g = await h.api('get', `/fixed-reports/grand-total-history?${q()}`);
    const gr = g.body.rows.find((x: any[]) => x[0] === before.awbNo);
    expect(gr).toBeTruthy();
    expect(gr[gr.length - 1]).toBe('AWB edit');
  });

  it('invoice reports and aging follow the invoice', async () => {
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, from: today(), to: today(), seriesId: ids.series, shipmentIds: [ships[1].id] });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    const bs = await h.api('get', `/fixed-reports/bill-submission?${q()}`);
    expect(bs.body.rows.some((r: any[]) => r[0] === inv.body.invoiceNo && r[2] === ships[1].awbNo)).toBe(true);
    const sb = await h.api('get', `/fixed-reports/sales-billing?${q()}`);
    expect(sb.body.rows.find((r: any[]) => r[1] === inv.body.invoiceNo)?.[11]).toBe(Number(inv.body.total));
    const ag = await h.api('get', `/fixed-reports/customer-aging?to=${today()}&customerId=${ids.customer}`);
    expect(ag.body.rows[0][4]).toBeGreaterThan(0);
    const unb = await h.api('get', `/fixed-reports/unbilled?${q()}`);
    expect(unb.body.rows.some((r: any[]) => r[2] === ships[1].awbNo)).toBe(false);
  });

  it('exports CSV and checks permissions', async () => {
    const csv = await h.api('get', `/fixed-reports/unbilled/export.csv?${q()}`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('AWB');
    expect(csv.text).toContain(ships[0].awbNo);
    expect((await h.api('get', `/fixed-reports/unbilled?from=${today()}&to=2000-01-01`)).status).toBe(400);
    const ops = await h.userWithRole('Data Entry', 'fr.ops@test.local');
    expect((await h.api('get', '/fixed-reports', ops.token)).status).toBe(403);
  });
});

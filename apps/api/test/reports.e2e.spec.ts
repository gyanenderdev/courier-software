/**
 * Phase 6 reports: MIS grouping and filters, AWB register, sales register,
 * pending AWBs, outstanding, CSV exports and who may see cost / profit.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { istDay } from '../src/reports/aggregate';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('reports (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const awbs: string[] = [];
  const today = istDay(new Date());
  const consignee = (country: string) => ({ name: 'Jo', phone: '+61400000000', line1: '1 St', city: country === 'AU' ? 'Sydney' : 'Auckland', country });
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', country: 'IN' };

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.other = (await h.api('post', '/customers').send({ code: 'R0002', name: 'Report Two', billingCompanyId: companies.body[0].id })).body.id;
    for (const [customerId, country, w] of [[ids.customer, 'AU', 2], [ids.customer, 'NZ', 5], [ids.other, 'AU', 1], [ids.customer, 'AU', 3]] as const) {
      const r = await h.api('post', '/shipments').send({ customerId, serviceId: ids.service, shipper, consignee: consignee(country), actualWeight: w });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      awbs.push(r.body.awbNo);
    }
    // The last one is cancelled: it must drop out of MIS.
    const s = await h.api('get', `/shipments/${awbs[3]}`);
    expect((await h.api('post', `/shipments/${s.body.id}/cancel`).send({ reason: 'test' })).status).toBe(201);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('MIS by customer, destination and day, cancelled left out', async () => {
    const byCustomer = await h.api('get', `/reports/mis?groupBy=customer&from=${today}&to=${today}`);
    expect(byCustomer.status).toBe(200);
    expect(byCustomer.body.total.awbs).toBe(3);
    const mine = byCustomer.body.rows.find((r: any) => r.key === ids.customer);
    expect(mine.awbs).toBe(2);
    expect(Number(mine.sale)).toBeGreaterThan(0);
    expect(byCustomer.body.showCost).toBe(true);
    expect(mine).toHaveProperty('profit');

    const byDest = await h.api('get', `/reports/mis?groupBy=destination&from=${today}&to=${today}&customerId=${ids.customer}`);
    expect(byDest.body.rows.map((r: any) => [r.key, r.awbs]).sort()).toEqual([['AU', 1], ['NZ', 1]]);

    const byDay = await h.api('get', `/reports/mis?groupBy=day&from=${today}&to=${today}`);
    expect(byDay.body.rows).toHaveLength(1);
    expect(byDay.body.rows[0].key).toBe(today);

    const byStatus = await h.api('get', `/reports/mis?groupBy=status&from=${today}&to=${today}`);
    expect(byStatus.body.rows.find((r: any) => r.key === 'CANCELLED').awbs).toBe(1);

    const unbilled = await h.api('get', `/reports/mis?groupBy=customer&invoiced=true&from=${today}&to=${today}`);
    expect(unbilled.body.total.awbs).toBe(0);
  });

  it('rejects bad ranges', async () => {
    expect((await h.api('get', '/reports/mis?from=2026-12-10&to=2026-12-01')).status).toBe(400);
    expect((await h.api('get', '/reports/mis?from=2024-01-01&to=2026-01-01')).status).toBe(400);
    expect((await h.api('get', '/reports/mis?from=10-12-2026')).status).toBe(400);
  });

  it('AWB register lists every AWB and exports CSV', async () => {
    const r = await h.api('get', `/reports/awb-register?from=${today}&to=${today}`);
    expect(r.body.total).toBe(4);
    expect(r.body.rows.map((x: any) => x.awbNo)).toEqual(awbs);
    expect(r.body.rows[0]).toHaveProperty('purchaseAmount');
    const csv = await h.api('get', `/reports/awb-register.csv?from=${today}&to=${today}&status=CANCELLED`);
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    const lines = csv.text.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('"Purchase"');
    expect(lines[1]).toContain(awbs[3]);
  });

  it('hides cost and profit without reports:profitability, and export needs reports:export', async () => {
    const sup = await h.userWithRole('Supervisor', 'sup.reports@test.local');
    const r = await h.api('get', `/reports/mis?groupBy=customer&from=${today}&to=${today}`, sup.token);
    expect(r.status).toBe(200);
    expect(r.body.showCost).toBe(false);
    expect(JSON.stringify(r.body)).not.toMatch(/purchase|profit|margin/i);
    const reg = await h.api('get', `/reports/awb-register?from=${today}&to=${today}`, sup.token);
    expect(reg.body.rows[0]).not.toHaveProperty('purchaseAmount');
    expect(JSON.stringify(reg.body)).not.toContain('vendor');
    expect((await h.api('get', `/reports/mis.csv?from=${today}&to=${today}`, sup.token)).status).toBe(403);
    expect((await h.api('get', '/reports/outstanding', sup.token)).status).toBe(403);
    const entry = await h.userWithRole('Data Entry', 'entry.reports@test.local');
    expect((await h.api('get', '/reports/mis', entry.token)).status).toBe(403);
  });

  it('sales register nets credit notes; outstanding and pending report', async () => {
    const companies = await h.api('get', '/companies');
    const utcToday = new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); // invoice periods are IST dates
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, seriesId: companies.body[0].series[0].id, from: utcToday, to: utcToday });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    const cn = await h.api('post', '/notes').send({ customerId: ids.customer, kind: 'CREDIT', invoiceId: inv.body.id, noteDate: today, reason: 'Weight correction', taxableAmount: 100 });
    expect(cn.status, JSON.stringify(cn.body)).toBe(201);

    const s = await h.api('get', `/reports/sales?from=${today}&to=${today}`);
    expect(s.body.invoices).toHaveLength(1);
    expect(s.body.notes).toHaveLength(1);
    expect(Number(s.body.totals.net.taxableAmount)).toBeCloseTo(Number(inv.body.taxableAmount) - 100, 2);
    const csv = await h.api('get', `/reports/sales.csv?from=${today}&to=${today}`);
    expect(csv.text).toContain('"CREDIT NOTE"');
    expect(csv.text).toMatch(/"-100(\.00)?"/);

    const o = await h.api('get', '/reports/outstanding');
    expect(o.body.rows.find((r: any) => r.customer.id === ids.customer)).toBeTruthy();
    expect((await h.api('get', '/reports/outstanding.csv')).text).toContain('"TOTAL"');

    const p = await h.api('get', '/reports/pending');
    expect(p.body.total).toBe(3); // cancelled is not pending
    expect(p.body.byAge['0-2']).toBe(3);
    expect(p.body.rows[0].ageDays).toBe(0);
    expect((await h.api('get', '/reports/pending?minDays=1')).body.total).toBe(0);
  });
});

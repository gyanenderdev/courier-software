/**
 * Phase 40: advanced dashboard. KPIs with previous-period change, trend,
 * breakdowns, open pipeline, exceptions, receivables and who sees money.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { istDay } from '../src/reports/aggregate';
import { previousPeriod } from '../src/reports/dashboard';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

describe('previousPeriod', () => {
  it('is the same length, just before', () => {
    expect(previousPeriod('2026-12-01', '2026-12-21')).toEqual({ from: '2026-11-10', to: '2026-11-30' });
    expect(previousPeriod('2026-03-01', '2026-03-01')).toEqual({ from: '2026-02-28', to: '2026-02-28' });
  });
});

run('dashboard (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const today = istDay(new Date());
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', country: 'IN' };
  const consignee = (country: string) => ({ name: 'Jo', phone: '+61400000000', line1: '1 St', city: 'Sydney', country });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [services, companies] = await Promise.all([h.api('get', '/services'), h.api('get', '/companies')]);
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.customer = (await h.api('post', '/customers').send({ code: 'DB001', name: 'Dash Cust', billingCompanyId: companies.body[0].id })).body.id;
    const awbs: string[] = [];
    for (const [country, w] of [['AU', 2], ['NZ', 5], ['AU', 3]] as const) {
      const r = await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee: consignee(country), actualWeight: w });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      awbs.push(r.body.awbNo);
    }
    const s = await h.api('get', `/shipments/${awbs[2]}`);
    expect((await h.api('post', `/shipments/${s.body.id}/cancel`).send({ reason: 'test' })).status).toBe(201);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('gives KPIs, trend, breakdowns and pipeline for the period', async () => {
    const r = await h.api('get', `/dashboard?from=${today}&to=${today}&customerId=${ids.customer}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const b = r.body;
    expect(b.kpis.awbs).toBe(2);
    expect(b.kpis.cancelled).toBe(1);
    expect(b.kpis.awbsPrev).toBe(0);
    expect(b.kpis.awbsChange).toBeNull();
    expect(Number(b.kpis.weight)).toBeGreaterThanOrEqual(7);
    expect(Number(b.kpis.sale)).toBeGreaterThan(0);
    expect(b.kpis).toHaveProperty('profit');
    expect(b.kpis.intl).toBe(2);
    expect(b.trend.unit).toBe('day');
    expect(b.trend.points).toEqual([expect.objectContaining({ key: today, awbs: 2 })]);
    expect(b.breakdowns.destinations.map((x: any) => [x.key, x.awbs]).sort()).toEqual([['AU', 1], ['NZ', 1]]);
    expect(b.breakdowns.customers[0]).toMatchObject({ key: ids.customer, awbs: 2 });
    expect(b.breakdowns.vendors.length).toBeGreaterThan(0);
    expect(b.pipeline.BOOKED).toBe(2);
    expect(b.today.booked).toBe(2);
    expect(b.pipeline.ON_HOLD).toBe(b.exceptions.find((x: any) => x.key === 'onHold').count);
    expect(b.exceptions.map((x: any) => x.key)).toEqual(expect.arrayContaining(['tatBreached', 'stuck', 'onHold', 'unbilled', 'tickets', 'pickups']));
    expect(b.exceptions.find((x: any) => x.key === 'unbilled').count).toBe(2);
    expect(b.receivables).toMatchObject({ openInvoices: expect.any(Number) });
    expect(b.recent.length).toBeGreaterThan(0);
  });

  it('switches the trend to months for long periods and fills gaps', async () => {
    const r = await h.api('get', `/dashboard?from=2026-01-01&to=2026-12-31&customerId=${ids.customer}`);
    expect(r.status).toBe(200);
    expect(r.body.trend.unit).toBe('month');
    expect(r.body.trend.points.map((p: any) => p.key)).toHaveLength(12);
    const week = await h.api('get', `/dashboard?from=2026-12-01&to=2026-12-07`);
    expect(week.body.trend.points.map((p: any) => p.key)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07']);
  });

  it('rejects bad ranges', async () => {
    expect((await h.api('get', '/dashboard?from=2026-12-10&to=2026-12-01')).status).toBe(400);
    expect((await h.api('get', '/dashboard?from=2024-01-01&to=2026-01-01')).status).toBe(400);
  });

  it('hides money, cost, vendors and receivables from roles without those rights', async () => {
    const boy = await h.userWithRole('Pick Up Boy', 'boy.dash@test.local');
    const r = await h.api('get', `/dashboard?from=${today}&to=${today}&customerId=${ids.customer}`, boy.token);
    expect(r.status).toBe(200);
    expect(r.body.showMoney).toBe(false);
    expect(r.body.kpis).not.toHaveProperty('sale');
    expect(r.body.kpis).not.toHaveProperty('profit');
    expect(r.body.trend.points[0]).not.toHaveProperty('sale');
    expect(r.body.breakdowns.customers[0]).not.toHaveProperty('sale');
    expect(r.body.breakdowns).not.toHaveProperty('vendors');
    expect(r.body.receivables).toBeNull();
    expect(r.body.exceptions.map((x: any) => x.key)).not.toContain('unbilled');
    expect(r.body.kpis.awbs).toBe(2);
  });
});

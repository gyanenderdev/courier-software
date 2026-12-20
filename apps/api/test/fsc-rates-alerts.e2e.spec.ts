/** FSC master, vendor rates side by side, notifications dashboard. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

run('FSC, vendor compare, alerts dashboard (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const quote = async () => (await h.api('post', '/rates/quote').send({ customerId: ids.customer, serviceId: ids.service, destCountry: 'AU', actualWeight: 2 })).body[0];

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services')]);
    ids.customer = customers.body.items[0].id;
    const svc = services.body.find((s: any) => s.code === 'MOCK-EXP');
    ids.service = svc.id;
    ids.vendor = svc.vendorId;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('FSC master: the most specific rule in force wins, vendor fuel is the fallback', async () => {
    const before = await quote();
    expect(Number(before.sale.fscPercent)).toBe(20); // vendor fuel table from the seed
    expect(Number(before.purchase.fscPercent)).toBe(20);

    const general = await h.api('post', '/rates/fsc').send({ side: 'SALES', percent: 15, effectiveFrom: '2026-01-01' });
    expect(general.status, JSON.stringify(general.body)).toBe(201);
    expect(Number((await quote()).sale.fscPercent)).toBe(15);

    await h.api('post', '/rates/fsc').send({ side: 'SALES', serviceId: ids.service, percent: 12, effectiveFrom: '2026-01-01' });
    const mine = await h.api('post', '/rates/fsc').send({ side: 'SALES', customerId: ids.customer, percent: 9.5, effectiveFrom: istToday() });
    expect(mine.status).toBe(201);
    const q = await quote();
    expect(Number(q.sale.fscPercent)).toBe(9.5); // customer rule from today (IST) applies now
    expect(Number(q.sale.fuelSurcharge)).toBeCloseTo(Number(q.sale.freight) * 0.095, 1);

    // ended yesterday: back to the service rule
    const yesterday = new Date(Date.now() + 330 * 60_000 - 86_400_000).toISOString().slice(0, 10);
    expect((await h.api('patch', `/rates/fsc/${mine.body.id}`).send({ side: 'SALES', customerId: ids.customer, percent: 9.5, effectiveFrom: '2026-01-01', effectiveTo: yesterday })).status).toBe(200);
    expect(Number((await quote()).sale.fscPercent)).toBe(12);

    const p = await h.api('post', '/rates/fsc').send({ side: 'PURCHASE', vendorId: ids.vendor, percent: 18, effectiveFrom: '2026-01-01' });
    expect(p.status).toBe(201);
    expect(Number((await quote()).purchase.fscPercent)).toBe(18);
    expect((await h.api('post', '/rates/fsc').send({ side: 'PURCHASE', customerId: ids.customer, percent: 1, effectiveFrom: '2026-01-01' })).status).toBe(400);

    const list = await h.api('get', `/rates/fsc?side=SALES&on=${istToday()}`);
    expect(list.body.map((r: any) => Number(r.percent)).sort()).toEqual([12, 15]);
    expect((await h.api('delete', `/rates/fsc/${general.body.id}`)).status).toBe(200);
  });

  it('vendor rates side by side, cheapest first', async () => {
    const r = await h.api('post', '/rates/vendor-compare').send({ destCountry: 'AU', actualWeight: 2 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.length).toBeGreaterThan(0);
    const totals = r.body.filter((x: any) => x.total).map((x: any) => Number(x.total));
    expect(totals).toEqual([...totals].sort((a, b) => a - b));
    const mock = r.body.find((x: any) => x.serviceId === ids.service);
    expect(Number(mock.fscPercent)).toBe(18); // purchase FSC rule from the previous test
    expect(mock.vendor.id).toBe(ids.vendor);
    expect((await h.api('post', '/rates/vendor-compare').send({ destCountry: 'ZZ', actualWeight: 2 })).body).toEqual([]);
  });

  it('notifications dashboard counts by channel, event and day', async () => {
    const d = await h.api('get', '/notifications/dashboard?period=7d');
    expect(d.status, JSON.stringify(d.body)).toBe(200);
    expect(d.body.days).toHaveLength(7);
    expect(Object.keys(d.body.channels).sort()).toEqual(['EMAIL', 'SMS', 'WHATSAPP']);
    const total = Object.values(d.body.channels).reduce((n: number, c: any) => n + c.total, 0);
    expect(d.body.days.reduce((n: number, x: any) => n + x.total, 0)).toBe(total);
    expect((await h.api('get', '/notifications/dashboard?period=custom&from=2026-02-01&to=2026-01-01')).status).toBe(400);
    expect((await h.api('get', '/notifications/dashboard?period=month')).body.from.slice(8)).toBe('01');
  });
});

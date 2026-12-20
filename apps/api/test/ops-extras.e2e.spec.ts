/** Spot rate requests, master tracking events, weight bags, weight / charge comparison. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('Operations extras (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const ships: any[] = [];
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = (extra: Record<string, unknown> = {}, token?: string) =>
    h.api('post', token ? '/portal/shipments' : '/shipments', token).send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 4, contents: 'Shirts', ...extra });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, vendors, hubs] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/vendors'), h.api('get', '/hubs')]);
    ids.customer = customers.body.items[0].id;
    ids.other = customers.body.items[1]?.id ?? '';
    const svc = services.body.find((s: any) => s.code === 'MOCK-EXP');
    ids.service = svc.id;
    ids.vendor = vendors.body.find((v: any) => v.code === 'MOCK').id;
    ids.hub = hubs.body[0].id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('spot rate: request, quote, accept, book at that rate, then it is used up', async () => {
    const r = await h.api('post', '/spot-rates').send({ customerId: ids.customer, serviceId: ids.service, destCountry: 'au', pieces: 1, actualWeight: 4, dimensions: [{ length: 50, breadth: 40, height: 30, count: 1 }], requiredTotal: 2000 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.requestNo).toMatch(/^SR\d{6}$/);
    expect(Number(r.body.chargeableWeight)).toBe(12); // 50x40x30/5000
    // Not quoted yet: cannot be used on an AWB
    expect((await book({ spotRequestNo: r.body.requestNo })).status).toBe(400);

    const q = await h.api('post', `/spot-rates/${r.body.id}/quote`).send({ freightPerKg: 100, fscPercent: 10, gstPercent: 18, otherCharges: 50, purchaseTotal: 900 });
    expect(q.status, JSON.stringify(q.body)).toBe(201);
    expect(Number(q.body.quotedTotal)).toBe(1616.6); // (1200 + 120 + 50) * 1.18
    expect((await h.api('post', `/spot-rates/${r.body.id}/accept`)).status).toBe(201);

    const s = await book({ spotRequestNo: r.body.requestNo, actualWeight: 12 });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(Number(s.body.freight)).toBe(1200);
    expect(Number(s.body.fuelSurcharge)).toBe(120);
    expect(Number(s.body.taxableAmount)).toBe(1370);
    const after = await h.api('get', `/spot-rates/${r.body.id}`);
    expect(after.body.status).toBe('USED');
    expect((await book({ spotRequestNo: r.body.requestNo })).status).toBe(400);
  });

  it('spot rate from the customer portal: only their own, no purchase rate', async () => {
    await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Spot Portal', email: 'spot.portal@test.local', password: 'portal-pass-123' });
    const token = await h.login('spot.portal@test.local', 'portal-pass-123');
    const r = await h.api('post', '/portal/spot-rates', token).send({ destCountry: 'US', pieces: 2, actualWeight: 20 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.customerId).toBe(ids.customer);
    await h.api('post', `/spot-rates/${r.body.id}/quote`).send({ freightPerKg: 300, purchaseTotal: 4000 });
    const list = await h.api('get', '/portal/spot-rates', token);
    const mine = list.body.find((x: any) => x.id === r.body.id);
    expect(mine.status).toBe('QUOTED');
    expect(mine.purchaseTotal).toBeUndefined();
    expect((await h.api('post', `/portal/spot-rates/${r.body.id}/reject`, token)).body.status).toBe('REJECTED');
  });

  it('master tracking event goes to every AWB on the MAWB and can be removed', async () => {
    for (let i = 0; i < 2; i++) {
      const s = await book({ mawbNo: '176-99887766' });
      expect(s.status, JSON.stringify(s.body)).toBe(201);
      ships.push(s.body);
    }
    expect((await h.api('post', '/master-events').send({ masterNo: '000-0000', eventAt: new Date().toISOString(), description: 'Arrived' })).status).toBe(400);
    const e = await h.api('post', '/master-events').send({ masterNo: '176-99887766', eventAt: new Date().toISOString(), description: 'Arrived at destination airport', location: 'SYD' });
    expect(e.status, JSON.stringify(e.body)).toBe(201);
    expect(e.body.awbCount).toBe(2);
    const t = await h.api('get', `/shipments/${ships[0].id}`);
    expect(t.body.events.some((x: any) => x.description === 'Arrived at destination airport')).toBe(true);
    const list = await h.api('get', '/master-events?masterNo=176-99887766');
    expect(list.body.awbs).toHaveLength(2);
    expect((await h.api('delete', `/master-events/${e.body.id}`)).status).toBe(200);
    const t2 = await h.api('get', `/shipments/${ships[0].id}`);
    expect(t2.body.events.some((x: any) => x.description === 'Arrived at destination airport')).toBe(false);
  });

  it('weight bags: scale weights per bag and the difference per manifest', async () => {
    const s = ships[0];
    expect((await h.api('post', '/shipments/inscan').send({ awbNo: s.awbNo })).status).toBe(201);
    const bag = await h.api('post', '/bags').send({ hubId: ids.hub, destination: 'SYD' });
    expect((await h.api('post', `/bags/${bag.body.id}/scan`).send({ awbNo: s.awbNo })).status).toBe(201);
    await h.api('post', `/bags/${bag.body.id}/close`).send({});
    const m = await h.api('post', '/manifests').send({ hubId: ids.hub, vendorId: ids.vendor, mawbNo: '176-11112222' });
    expect((await h.api('post', `/manifests/${m.body.id}/bags`).send({ bagNo: bag.body.bagNo })).status).toBe(201);
    const saved = await h.api('patch', `/weight-bags/${m.body.id}`).send({ bags: [{ id: bag.body.id, scaleWeight: 5.5 }] });
    expect(saved.status, JSON.stringify(saved.body)).toBe(200);
    const list = await h.api('get', '/weight-bags?q=176-11112222');
    const row = list.body.find((x: any) => x.id === m.body.id);
    expect(row).toMatchObject({ totalBags: 1, weighedBags: 1, scaleWeight: 5.5, manifestWeight: 4, difference: 1.5 });
    expect((await h.api('patch', `/weight-bags/${m.body.id}`).send({ bags: [{ id: 'other', scaleWeight: 1 }] })).status).toBe(400);
  });

  it('weight and charge comparison from a vendor CSV', async () => {
    const csv = `AWB No,Weight\n${ships[0].awbNo},4\n${ships[1].awbNo},6\nXX999,3\n`;
    const w = await h.api('post', '/vendor-comparisons').send({ kind: 'WEIGHT', referenceNo: 'DHL-NOV', csv });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    expect(w.body.summary).toMatchObject({ rows: 3, matched: 1, higher: 1, notFound: 1, extra: 2 });
    const c = await h.api('post', '/vendor-comparisons').send({ kind: 'CHARGE', referenceNo: 'DHL-NOV', csv: `Tracking,Amount\n${ships[0].awbNo},500\n` });
    expect(c.body.summary.rows).toBe(1);
    expect(['NO_COST', 'MATCHED', 'HIGHER', 'LOWER']).toContain(c.body.lines[0].status);
    expect((await h.api('post', '/vendor-comparisons').send({ kind: 'WEIGHT', referenceNo: 'x', csv: 'Foo,Bar\n1,2\n' })).status).toBe(400);
    const csvOut = await h.api('get', `/vendor-comparisons/${w.body.id}/export.csv`);
    expect(csvOut.text).toContain('NOT_FOUND');
    expect((await h.api('get', '/vendor-comparisons?kind=WEIGHT')).body.some((x: any) => x.id === w.body.id)).toBe(true);
  });
});

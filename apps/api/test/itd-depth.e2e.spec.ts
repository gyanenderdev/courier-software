/** ITD form depth: service per-piece limits, charge master switches and default charges, partial updates keep fields. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('ITD form depth (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = (extra: Record<string, unknown> = {}) =>
    h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, contents: 'Shirts', ...extra });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('service limits per piece, max pieces, max box side, and the skip switch', async () => {
    const r = await h.api('put', `/services/${ids.service}/settings`).send({ maxActualWtPerPcs: 20, maxPiecesPerAwb: 3, maxDimPerLine: 120 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const heavy = await book({ boxes: [{ length: 30, breadth: 30, height: 30, weight: 25 }] });
    expect(heavy.status).toBe(400);
    expect(heavy.body.message).toContain('at most 20 kg');
    const long = await book({ boxes: [{ length: 150, breadth: 30, height: 30, weight: 5 }] });
    expect(long.body.message).toContain('120 cm');
    expect((await book({ boxes: [{ length: 10, breadth: 10, height: 10, weight: 2, count: 4 }] })).body.message).toContain('at most 3 pieces');
    await h.api('put', `/services/${ids.service}/settings`).send({ maxActualWtPerPcs: 20, skipLimitChecks: true });
    expect((await book({ boxes: [{ length: 30, breadth: 30, height: 30, weight: 25 }] })).status).toBe(201);
    await h.api('put', `/services/${ids.service}/settings`).send({});
  });

  it('charge master keeps every ITD switch, a PATCH of one field leaves the rest, default charges go on new AWBs', async () => {
    const c = await h.api('post', '/charge-master').send({ code: 'DEFDOC', name: 'Documentation', basis: 'FIXED', defaultAmount: 75, sac: '996812', isDefault: true, hideInInvoice: true, applyFscPurchase: true });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const off = await h.api('patch', `/charge-master/${c.body.id}`).send({ active: false });
    expect(off.body).toMatchObject({ active: false, isDefault: true, hideInInvoice: true, applyFscPurchase: true, sac: '996812' });
    await h.api('patch', `/charge-master/${c.body.id}`).send({ active: true });
    const s = await book({ actualWeight: 2 });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const full = (await h.api('get', `/shipments/${s.body.id}`)).body;
    const lines = (full.rateBreakup?.sale?.charges ?? full.rateBreakup?.charges ?? []) as any[];
    expect(JSON.stringify(full.rateBreakup)).toContain('DEFDOC');
    expect(lines.length === 0 || lines.some((x) => x.code === 'DEFDOC')).toBe(true);
    await h.api('patch', `/charge-master/${c.body.id}`).send({ active: false });
  });

  it('pincode master keeps district, zones and branding', async () => {
    const r = await h.api('put', '/pincodes').send({ pincode: '110099', city: 'Delhi', district: 'South', zoneCodes: 'N1', brandingPickup: true });
    expect(r.status, JSON.stringify(r.body)).toBeLessThan(300);
    const list = await h.api('get', '/pincodes?q=110099');
    const row = (list.body.items ?? list.body).find((p: any) => p.pincode === '110099');
    expect(row).toMatchObject({ district: 'South', zoneCodes: 'N1', brandingPickup: true, brandingDelivery: false });
  });
});

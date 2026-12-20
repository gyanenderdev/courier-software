/**
 * Weight rules (CFT contract) per customer / service, box count per row,
 * consigner and ADD weight, and weights typed by hand.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const n = (v: unknown) => Number(v);

run('weight rules (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  let clerk: string;
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const box = { length: 40, breadth: 30, height: 30, weight: 4 }; // 36000 cm3: 7.2 kg at 5000, 9 kg at 4000
  const book = (extra: Record<string, unknown>, token?: string) =>
    h.api('post', '/shipments', token).send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, ...extra });
  const quote = async (extra: Record<string, unknown> = {}) =>
    (await h.api('post', '/rates/quote').send({ customerId: ids.customer, serviceId: ids.service, destCountry: 'AU', boxes: [box], ...extra })).body[0];

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    clerk = (await h.userWithRole('Data Entry', 'weight.clerk@test.local')).token;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('without a rule the service divisor applies', async () => {
    const q = await quote();
    expect(n(q.weights.volumetricWeight)).toBe(7.2);
    expect(n(q.weights.chargeableWeight)).toBe(7.5);
    expect(q.weightRuleId).toBeNull();
  });

  it('a service rule, then a more specific customer + service rule', async () => {
    expect((await h.api('post', '/weight-rules').send({ halfWeight: true })).status).toBe(400); // needs customer or service
    const svc = await h.api('post', '/weight-rules').send({ serviceId: ids.service, volumetricDivisor: 4000 });
    expect(svc.status, JSON.stringify(svc.body)).toBe(201);
    let q = await quote();
    expect(n(q.weights.volumetricWeight)).toBe(9);
    expect(q.weightRuleId).toBe(svc.body.id);

    const cust = await h.api('post', '/weight-rules').send({ customerId: ids.customer, serviceId: ids.service, volumetricDivisor: 4000, halfWeight: true });
    expect(cust.status).toBe(201);
    ids.rule = cust.body.id;
    q = await quote();
    expect(q.weightRuleId).toBe(cust.body.id);
    expect(n(q.weights.chargeableWeight)).toBe(6.5); // 4 + (9 - 4) / 2 = 6.5
    expect(q.weights.basis).toBe('HALF');

    // same scope twice is refused
    expect((await h.api('post', '/weight-rules').send({ customerId: ids.customer, serviceId: ids.service })).status).toBe(400);
    expect((await h.api('post', '/weight-rules', clerk).send({ serviceId: ids.service })).status).toBe(403);
  });

  it('no volumetric weight and a minimum weight', async () => {
    const r = await h.api('patch', `/weight-rules/${ids.rule}`).send({ customerId: ids.customer, serviceId: ids.service, volumetricDivisor: 0, minWeight: 5 });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const q = await quote();
    expect(n(q.weights.volumetricWeight)).toBe(0);
    expect(n(q.weights.chargeableWeight)).toBe(5);
    expect(q.weights.basis).toBe('ADD');
    await h.api('patch', `/weight-rules/${ids.rule}`).send({ customerId: ids.customer, serviceId: ids.service, active: false });
  });

  it('box count per row sets pieces and weights', async () => {
    const s = await book({ boxes: [{ ...box, count: 3 }, { length: 10, breadth: 10, height: 10, weight: 1 }] });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(s.body.pieces).toBe(4);
    expect(n(s.body.actualWeight)).toBe(13);
    expect(s.body.boxes.find((b: any) => b.count === 3)).toBeTruthy();
    ids.awb = s.body.id;
  });

  it('consigner and ADD weight raise chargeable weight; kept on later edits', async () => {
    const s = await book({ actualWeight: 2, consignerWeight: 3.2, addWeight: 1 });
    expect(s.status).toBe(201);
    expect(n(s.body.chargeableWeight)).toBe(3.5);
    expect(s.body.weightBasis).toBe('CONSIGNER');
    const u = await h.api('patch', `/shipments/${s.body.id}`).send({ referenceNo: 'PO-1' });
    expect(n(u.body.chargeableWeight)).toBe(3.5);
    const u2 = await h.api('patch', `/shipments/${s.body.id}`).send({ addWeight: 6 });
    expect(n(u2.body.chargeableWeight)).toBe(6);
    expect(u2.body.weightBasis).toBe('ADD');
  });

  it('typing weights by hand needs awb.weight:manual and can be cleared', async () => {
    expect((await book({ actualWeight: 2, weightOverride: { chargeableWeight: 1 } }, clerk)).status).toBe(403);
    const s = await book({ actualWeight: 2, weightOverride: { chargeableWeight: 1.5, volumetricWeight: 0 } });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(s.body).toMatchObject({ chargeableWeight: '1.5', volumetricWeight: '0', weightBasis: 'MANUAL' });
    const clr = await h.api('patch', `/shipments/${s.body.id}`).send({ weightOverride: null });
    expect(clr.status).toBe(200);
    expect(n(clr.body.chargeableWeight)).toBe(2);
    expect(clr.body.weightOverride).toBeNull();
    expect((await h.api('patch', `/shipments/${s.body.id}`, clerk).send({ weightOverride: { chargeableWeight: 9 } })).status).toBe(403);
  });
});

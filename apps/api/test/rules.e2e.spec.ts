/**
 * Rule masters on a booking: service mapping, TAT (expected delivery), vendor mapping, rate modifier.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('Rule masters on booking (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  let base: any;
  let customers: any[];
  let svc: any;

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    customers = (await h.api('get', '/customers')).body.items;
    svc = (await h.api('get', '/services')).body.find((s: any) => s.code === 'MOCK-EXP');
    base = {
      customerId: customers[0].id, serviceId: svc.id, contents: 'Cotton shirts', declaredValue: 0,
      shipper: { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' },
      consignee: { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' },
      boxes: [{ length: 30, breadth: 20, height: 10, weight: 2 }],
    };
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('adds rate-modifier charges to the sale side', async () => {
    const plain = await h.api('post', '/shipments').send(base);
    expect(plain.status, JSON.stringify(plain.body)).toBe(201);
    const ch = await h.api('post', '/charge-master').send({ code: 'RMTEST', name: 'Rule test charge', basis: 'FIXED', defaultAmount: 0 });
    expect(ch.status, JSON.stringify(ch.body)).toBe(201);
    const rm = await h.api('post', '/masters/rate-modifier').send({ name: 'AU lithium surcharge', data: { charge: 'RMTEST', billingType: 'SALES', from: '2020-01-01', fixedAmount: 150, destCountries: 'AU', contents: 'lithium' } });
    expect(rm.status, JSON.stringify(rm.body)).toBe(201);
    const no = await h.api('post', '/shipments').send(base);
    expect(Number(no.body.otherCharges)).toBe(Number(plain.body.otherCharges));
    const yes = await h.api('post', '/shipments').send({ ...base, contents: 'Phone with LITHIUM battery' });
    expect(yes.status).toBe(201);
    expect(Number(yes.body.otherCharges)).toBe(Number(plain.body.otherCharges) + 150);
    expect(Number(yes.body.taxableAmount)).toBeCloseTo(Number(plain.body.taxableAmount) + 150, 2);
    await h.api('patch', `/masters/rate-modifier/${rm.body.id}`).send({ active: false });
  });

  it('sets the expected delivery date from TAT, skipping holidays', async () => {
    const today = new Date(Date.now() + 5.5 * 3600_000);
    const day = (n: number) => new Date(today.getTime() + n * 86400_000).toISOString().slice(0, 10);
    await h.api('post', '/masters/tat').send({ name: 'Default AU', data: { days: 5, from: '2020-01-01', destCountries: 'AU' } });
    await h.api('post', '/masters/tat').send({ name: 'Customer AU', data: { days: 2, from: '2020-01-01', destCountries: 'AU', customer: customers[0].code } });
    await h.api('post', '/masters/tat-holiday').send({ name: 'Holiday', data: { date: day(1) } });
    const s = await h.api('post', '/shipments').send(base);
    expect(s.body.tatDays).toBe(2);
    expect(new Date(new Date(s.body.expectedDeliveryAt).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10)).toBe(day(3));
    const nz = await h.api('post', '/shipments').send({ ...base, consignee: { ...base.consignee, country: 'NZ', city: 'Auckland', pincode: '1010' } });
    expect(nz.status, JSON.stringify(nz.body)).toBe(201);
    expect(nz.body.expectedDeliveryAt).toBeNull();
    // editing the destination recomputes the expected delivery date
    const moved = await h.api('patch', `/shipments/${nz.body.id}`).send({ consignee: base.consignee });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body.tatDays).toBe(2);
    expect(new Date(new Date(moved.body.expectedDeliveryAt).getTime() + 5.5 * 3600_000).toISOString().slice(0, 10)).toBe(day(3));
  });

  it('uses the mapped vendor for the purchase side', async () => {
    const v = await h.api('post', '/vendors').send({ code: 'ALT', name: 'Alternate vendor', carrierCode: 'mock' });
    expect(v.status, JSON.stringify(v.body)).toBe(201);
    await h.api('post', '/masters/vendor-mapping').send({ name: 'Heavy via ALT', data: { service: svc.code, vendor: 'ALT', from: '2020-01-01', minWeight: 10 } });
    const light = await h.api('post', '/shipments').send(base);
    expect(light.body.costVendorId).toBe(svc.vendorId);
    const heavy = await h.api('post', '/shipments').send({ ...base, boxes: [{ length: 50, breadth: 40, height: 40, weight: 15 }] });
    expect(heavy.status, JSON.stringify(heavy.body)).toBe(201);
    expect(heavy.body.costVendorId).toBe(v.body.id);
  });

  it('blocks a service the customer is not mapped to', async () => {
    await h.api('post', '/masters/service-mapping').send({ name: 'Only first customer', data: { service: svc.code, customer: customers[0].code, from: '2020-01-01' } });
    expect((await h.api('post', '/shipments').send(base)).status).toBe(201);
    const other = customers.find((c: any) => c.id !== customers[0].id);
    if (!other) return;
    const r = await h.api('post', '/shipments').send({ ...base, customerId: other.id });
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/Service mapping/);
  });
});

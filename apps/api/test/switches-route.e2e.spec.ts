/**
 * Route switches of a service: lanes, vendor from pincode + weight (CLVS),
 * location wise vendor, postal code wise service, zone priority in vendor
 * mapping, origin zone by state and rate zone from the shipper country.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service';
import { RatesService } from '../src/rates/rates.module';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('service route switches (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  let prisma: PrismaService;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = (extra: Record<string, unknown> = {}) => h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1, ...extra });
  const sw = (on: Record<string, boolean>) => h.api('put', `/services/${ids.service}/switches`).send({ is_gst_apply: true, show_in_rate_cal_rate_api: true, show_service_field_from_portal: true, ...on });
  const rule = (type: string, data: Record<string, unknown>) => prisma.masterRecord.create({ data: { type, name: 'test', data: { service: ids.service, from: '2020-01-01', ...data } } });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    prisma = app.get(PrismaService);
    const [customers, services] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services')]);
    ids.customer = customers.body.items[0].id;
    const svc = services.body.find((s: any) => s.code === 'MOCK-EXP');
    ids.service = svc.id;
    ids.vendor = svc.vendorId;
    ids.vendor2 = (await prisma.vendor.create({ data: { code: 'V2ROUTE', name: 'Second vendor' } })).id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('lanes: only ticked lanes, in booking and rate calculator', async () => {
    expect((await sw({ in_to_gb: true })).status).toBe(200);
    const r = await book();
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/does not run IN to rest of world/);
    const q = (await h.api('post', '/rates/quote').send({ customerId: ids.customer, destCountry: 'AU', actualWeight: 1 })).body as any[];
    expect(q.map((x) => x.serviceId)).not.toContain(ids.service);
    await sw({});
    expect((await book()).status).toBe(201);
  });

  it('vendor from pincode + weight (CLVS)', async () => {
    await sw({ get_vendor_pincode_weight_wise: true });
    const r = await book();
    expect(r.status).toBe(400);
    expect(r.body.message).toMatch(/No vendor for postal code 2000/);
    // a rule without pincodes does not count
    await rule('vendor-mapping', { vendor: ids.vendor2, destCountries: ['AU'] });
    expect((await book()).status).toBe(400);
    await rule('vendor-mapping', { vendor: ids.vendor2, destPincodes: ['2000'], maxWeight: 5 });
    const ok = await book();
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect((await prisma.shipment.findUniqueOrThrow({ where: { id: ok.body.id } })).costVendorId).toBe(ids.vendor2);
    expect((await book({ actualWeight: 9 })).status).toBe(400); // over the rule's weight
    await sw({});
  });

  it('location wise vendor and postal code wise service', async () => {
    await sw({ get_locationwise_vendor: true });
    expect((await book()).status).toBe(400);
    await rule('vendor-mapping', { vendor: ids.vendor, originStates: ['DELHI'] });
    expect((await book()).status).toBe(201);

    await sw({ postal_code_wise_service: true });
    expect((await book()).status).toBe(400);
    await rule('service-mapping', { destPincodes: ['2000'] });
    expect((await book()).status).toBe(201);
    expect((await book({ consignee: { ...consignee, pincode: '3000' } })).status).toBe(400);
    await prisma.masterRecord.deleteMany({ where: { type: 'service-mapping' } });
    await sw({});
  });

  it('zone priority in vendor mapping', async () => {
    await prisma.masterRecord.deleteMany({ where: { type: 'vendor-mapping' } });
    const zone = await prisma.zoneCountry.findFirstOrThrow({ where: { countryCode: 'AU' } });
    await rule('vendor-mapping', { vendor: ids.vendor2, destZone: zone.zoneId });
    await rule('vendor-mapping', { vendor: ids.vendor, destCountries: ['AU'], destStates: ['NSW'] });
    const vendorOf = async () => (await prisma.shipment.findUniqueOrThrow({ where: { id: (await book({ consignee: { ...consignee, state: 'NSW' } })).body.id } })).costVendorId;
    expect(await vendorOf()).toBe(ids.vendor); // more conditions win
    await sw({ vendor_map_zone_priority: true });
    expect(await vendorOf()).toBe(ids.vendor2);
    await prisma.masterRecord.deleteMany({ where: { type: 'vendor-mapping' } });
    await sw({});
  });

  it('origin zone by shipper state, and rate zone from the shipper country', async () => {
    const rates = app.get(RatesService);
    const base = await prisma.rateContract.findFirstOrThrow({ where: { kind: 'CUSTOMER', serviceId: ids.service, customerId: null }, include: { slabs: true } });
    const dz = await prisma.zone.create({ data: { code: 'DLORI', name: 'Delhi origin' } });
    await prisma.masterRecord.create({ data: { type: 'state', code: 'DL', name: 'Delhi', data: { zones: ['DLORI'] } } });
    const { id: _id, slabs, createdAt: _c, updatedAt: _u, ...rest } = base;
    const scoped = await prisma.rateContract.create({ data: { ...rest, name: 'Delhi only', originZoneId: dz.id, slabs: { create: slabs.map(({ id: _x, contractId: _y, ...s }) => s) } } as any });
    const q = { serviceId: ids.service, destCountry: 'AU', docType: 'NDOX', at: new Date(), scope: { originCountry: 'IN', originState: 'Delhi' } };
    expect((await rates.findContract('CUSTOMER', q))?.id).not.toBe(scoped.id); // country zone: Delhi zone does not fit
    expect((await rates.findContract('CUSTOMER', { ...q, originZoneBy: 'STATE' }))?.id).toBe(scoped.id);

    // rate zone from the shipper country: an AU shipper to IN prices on the AU zone
    expect(await rates.findContract('CUSTOMER', { ...q, destCountry: 'IN', scope: { originCountry: 'AU' } })).toBeNull();
    expect((await rates.findContract('CUSTOMER', { ...q, destCountry: 'IN', scope: { originCountry: 'AU' }, zoneFromShipper: true }))?.id).toBe(base.id);
  });
});

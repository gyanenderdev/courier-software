/** ITD manifest extras: header fields, charges grid, images, list filters, billing export. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

run('Manifest extras (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, vendors, hubs] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/vendors'), h.api('get', '/hubs')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.vendor = vendors.body.find((v: any) => v.code === 'MOCK').id;
    ids.otherVendor = vendors.body.find((v: any) => v.code !== 'MOCK')?.id ?? ids.vendor;
    ids.hub = hubs.body[0].id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('creates a manifest with extras and default charges, edits it and keeps charges', async () => {
    const dc = await h.api('post', '/masters/manifest-charge').send({ name: 'Airport handling', data: { default: true } });
    expect(dc.status, JSON.stringify(dc.body)).toBe(201);
    await h.api('post', '/masters/manifest-charge').send({ name: 'Optional X' });

    const m = await h.api('post', '/manifests').send({ hubId: ids.hub, vendorId: ids.vendor, flightNo: 'EK511', airline: 'Emirates', vehicleNo: 'DL1LX9999', lineHaulVendorId: ids.otherVendor, cdNo: 'CD-778', mawbNo: '176-55554444' });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    ids.m = m.body.id;
    const got = await h.api('get', `/manifests/${ids.m}`);
    expect(got.body.airline).toBe('Emirates');
    expect(got.body.lineHaulVendor.id).toBe(ids.otherVendor);
    expect(got.body.charges.map((c: any) => c.name)).toEqual(['Airport handling']);
    expect(got.body.manifestDate).toBeTruthy();

    const upd = await h.api('patch', `/manifests/${ids.m}`).send({ arrivalAt: new Date().toISOString(), vendorWeight: 12.5, dispatchedBy: 'VEHICLE', comment: 'Late truck' });
    expect(upd.status, JSON.stringify(upd.body)).toBe(200);
    expect(Number(upd.body.vendorWeight)).toBe(12.5);
    expect(upd.body.cdImagePath).toBeUndefined();

    const c = await h.api('post', `/manifests/${ids.m}/charges`).send({ name: 'Line haul', amount: 1500, gstPercent: 18 });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    const lh = c.body.charges.find((x: any) => x.name === 'Line haul');
    const handling = c.body.charges.find((x: any) => x.name === 'Airport handling');
    expect((await h.api('patch', `/manifests/${ids.m}/charges/${handling.id}`).send({ amount: 500 })).status).toBe(200);
    expect((await h.api('delete', `/manifests/${ids.m}/charges/nope`)).status).toBe(404);
    expect(lh).toBeTruthy();

    const list = await h.api('get', '/manifests?q=dl1lx9999');
    expect(list.status).toBe(200);
    expect(list.body.map((x: any) => x.id)).toEqual([ids.m]);
    expect(list.body[0].chargeTotal).toBe(2270); // 1500*1.18 + 500
    expect((await h.api('get', `/manifests?lineHaulVendorId=${ids.otherVendor}&from=${istToday()}&to=${istToday()}`)).body.some((x: any) => x.id === ids.m)).toBe(true);
    expect((await h.api('get', '/manifests?q=nothing-like-this')).body).toEqual([]);

    const csv = await h.api('get', `/manifests/billing.csv?q=CD-778`);
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Line haul');
    expect(csv.text).toContain(got.body.manifestNo);
    expect(csv.text).toContain('2270');
  });

  it('stores CD and MAWB images', async () => {
    expect((await h.api('get', `/manifests/${ids.m}/images/cd`)).status).toBe(404);
    const up = await h.api('post', `/manifests/${ids.m}/images/cd`).attach('file', PNG, 'cd.png');
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    expect(up.body.hasCdImage).toBe(true);
    expect(up.body.hasMawbImage).toBe(false);
    const img = await h.api('get', `/manifests/${ids.m}/images/cd`);
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toContain('image/png');
    expect((await h.api('post', `/manifests/${ids.m}/images/other`).attach('file', PNG, 'x.png')).status).toBe(404);
  });

  it('blocks a vendor change once bags are on the manifest', async () => {
    const s = await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, actualWeight: 2, contents: 'Docs', shipper: { name: 'A', phone: '9999999999', line1: 'x', city: 'Delhi', pincode: '110020', country: 'IN' }, consignee: { name: 'B', phone: '+61400000000', line1: 'y', city: 'Sydney', pincode: '2000', country: 'AU' } });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    await h.api('post', '/shipments/inscan').send({ awbNo: s.body.awbNo });
    const bag = await h.api('post', '/bags').send({ hubId: ids.hub });
    await h.api('post', `/bags/${bag.body.id}/scan`).send({ awbNo: s.body.awbNo });
    await h.api('post', `/bags/${bag.body.id}/close`).send({});
    expect((await h.api('post', `/manifests/${ids.m}/bags`).send({ bagNo: bag.body.bagNo })).status).toBe(201);
    if (ids.otherVendor !== ids.vendor) expect((await h.api('patch', `/manifests/${ids.m}`).send({ vendorId: ids.otherVendor })).status).toBe(400);
    const list = await h.api('get', `/manifests?awbNo=${s.body.awbNo}`);
    expect(list.body[0]).toMatchObject({ id: ids.m, bagCount: 1, awbCount: 1, pieces: 1 });
  });
});

/**
 * Tracking website, portal and zone switches: forwarding no. and POD on the
 * public tracking page, POD hidden on the portal, payment gateway off for a
 * customer, destination zone from the pincode / state master.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('tracking, portal and zone switches (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  let prisma: any;
  let portal: string;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = async () => (await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1 })).body;
  const svcSwitches = (on: Record<string, boolean>) => h.api('put', `/services/${ids.service}/switches`).send(on);

  beforeAll(async () => {
    process.env.PAYMENT_TEST_MODE = 'true';
    h = await bootTestApp();
    app = h.app;
    const { PrismaService } = await import('../src/prisma/prisma.service');
    prisma = app.get(PrismaService);
    ids.customer = (await h.api('get', '/customers')).body.items[0].id;
    ids.service = (await h.api('get', '/services')).body.find((s: any) => s.code === 'MOCK-EXP').id;
    await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Rahul', email: 'trk.portal@demo.test', password: 'portal-pass-123' });
    portal = await h.login('trk.portal@demo.test', 'portal-pass-123');
  }, 120_000);

  afterAll(async () => {
    delete process.env.PAYMENT_TEST_MODE;
    await app?.close();
  });

  it('public tracking shows the forwarding no. and POD as the switches allow', async () => {
    const s = await book();
    await prisma.shipment.update({ where: { id: s.id }, data: { forwardingNo: 'FWD111', forwardingNo2: 'FWD222', podPath: 'pods/x.jpg' } });
    const track = async () => (await h.http.get(`/api/tracking/public/${s.awbNo}`)).body;
    expect(await track()).toMatchObject({ forwardingNo: 'FWD111', podUrl: null });
    expect((await track()).id).toBeUndefined();

    await svcSwitches({ send_forwarding_no_2_in_website: true });
    expect((await track()).forwardingNo).toBe('FWD222');
    await svcSwitches({ hide_forwarding_no_from_website: true });
    expect((await track()).forwardingNo).toBeNull();
    await svcSwitches({});

    await h.api('put', `/customers/${ids.customer}/form/switches`).send({ is_gst_apply: true, is_fsc_apply: true, show_pod_on_website: true });
    expect((await track()).podUrl).toMatch(/\/docs\//);
    await svcSwitches({ hide_pod_image_from_website: true });
    expect((await track()).podUrl).toBeNull();

    // Portal POD
    expect((await h.api('get', `/portal/shipments/${s.awbNo}`, portal)).body.hasPod).toBe(true);
    await svcSwitches({ hide_pod_image_from_portal: true });
    expect((await h.api('get', `/portal/shipments/${s.awbNo}`, portal)).body.hasPod).toBe(false);
    await svcSwitches({});
  });

  it('payment gateway off for one customer', async () => {
    await h.api('put', `/wallets/${ids.customer}/settings`).send({ walletEnabled: true, walletLowAlert: 0 });
    expect((await h.api('get', '/portal/wallet/topup', portal)).body.enabled).toBe(true);
    await h.api('put', `/customers/${ids.customer}/form/switches`).send({ is_gst_apply: true, is_fsc_apply: true, disable_payment_gateway: true });
    expect((await h.api('get', '/portal/wallet/topup', portal)).body).toMatchObject({ enabled: false, disabledForCustomer: true });
    const r = await h.api('post', '/portal/wallet/topup', portal).send({ amount: 2500 });
    expect(r.status).toBe(400);
    expect(r.body.message).toContain('not available');
  });

  it('destination zone from the pincode or state master', async () => {
    const { RatesService } = await import('../src/rates/rates.module');
    const rates = app.get(RatesService);
    const z = await prisma.zone.create({ data: { code: 'PINZ1', name: 'Pincode zone 1' } });
    const zs = await prisma.zone.create({ data: { code: 'STZ1', name: 'State zone 1' } });
    await prisma.pincode.upsert({ where: { country_pincode: { country: 'IN', pincode: '400001' } }, create: { country: 'IN', pincode: '400001', city: 'Mumbai', zoneCodes: 'pinz1' }, update: { zoneCodes: 'pinz1' } });
    await prisma.masterRecord.create({ data: { type: 'state', code: 'MH', name: 'Maharashtra', data: { zones: ['STZ1'] } } });
    expect(await rates.destZones('PINCODE', 'IN', null, '400001')).toEqual([{ zoneId: z.id }]);
    expect(await rates.destZones('STATE', 'IN', 'maharashtra', null)).toEqual([{ zoneId: zs.id }]);
    const country = await rates.destZones('COUNTRY', 'IN', 'Maharashtra', '400001');
    expect(country.map((x: any) => x.zoneId)).not.toContain(z.id);
    expect(await rates.destZones('PINCODE', 'IN', null, '999999')).toEqual(country); // no zones: falls back to the country
  });
});

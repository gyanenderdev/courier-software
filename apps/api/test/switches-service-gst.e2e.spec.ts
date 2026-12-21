/**
 * Service "applicable / show" switches: GST applicable off leaves those AWBs out
 * of GST on the invoice; rate calculator and portal service field; older saved
 * services keep them on and the form shows them ticked.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

run('service GST and show switches (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = async () => (await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1 })).body;
  const sw = (on: Record<string, boolean>) => h.api('put', `/services/${ids.service}/switches`).send(on);

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.series = companies.body[0].series[0].id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('never-saved service shows the applicable switches ticked and charges GST', async () => {
    const st = (await h.api('get', `/services/${ids.service}/settings`)).body;
    expect(st.switches).toMatchObject({ is_gst_apply: true, show_in_rate_cal_rate_api: true, show_service_field_from_portal: true });
    const s = await book();
    const p = (await h.api('post', '/invoices/preview').send({ customerId: ids.customer, from: today(), to: today() })).body;
    expect(Number(p.igst) + Number(p.cgst) + Number(p.sgst)).toBeGreaterThan(0);
    ids.first = s.id;
  });

  it('GST applicable off: no GST for that service on the invoice', async () => {
    expect((await sw({ show_in_rate_cal_rate_api: true, show_service_field_from_portal: true })).status).toBe(200);
    expect((await h.api('get', `/services/${ids.service}/settings`)).body.switches).toMatchObject({ is_gst_apply: false, _rev: 2 });
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, from: today(), to: today(), seriesId: ids.series, shipmentIds: [ids.first] });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    const got = (await h.api('get', `/invoices/${inv.body.id}`)).body;
    expect(Number(got.igst) + Number(got.cgst) + Number(got.sgst)).toBe(0);
    expect(Number(got.total)).toBeCloseTo(Number(got.taxableAmount) + Number(got.nonTaxableAmount), 2);
  });

  it('rate calculator and portal service field', async () => {
    const quote = async () => (await h.api('post', '/rates/quote').send({ customerId: ids.customer, destCountry: 'AU', docType: 'NDOX', actualWeight: 2, boxes: [] })).body as any[];
    expect((await quote()).map((q) => q.serviceId)).toContain(ids.service);
    await sw({ is_gst_apply: true });
    expect((await quote()).map((q) => q.serviceId)).not.toContain(ids.service);

    await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Rahul', email: 'svc.portal@demo.test', password: 'portal-pass-123' });
    const portal = await h.login('svc.portal@demo.test', 'portal-pass-123');
    const s = await book();
    expect((await h.api('get', `/portal/shipments/${s.awbNo}`, portal)).body.service).toBeNull();
    await sw({ is_gst_apply: true, show_service_field_from_portal: true, show_in_rate_cal_rate_api: true });
    expect((await h.api('get', `/portal/shipments/${s.awbNo}`, portal)).body.service).toMatchObject({ code: 'MOCK-EXP' });
  });
});

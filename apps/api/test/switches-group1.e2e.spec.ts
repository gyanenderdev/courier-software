/**
 * Switches that need no carrier: vendor GST applicable (purchase bills), COD
 * received check on delivery, portal billing history and total counts, and the
 * invoice link in the delivered email.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shipmentVars } from '../src/notifications/sources';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

run('no-carrier switches (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  let portal: string;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = async (extra: Record<string, unknown> = {}) => (await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, hubId: ids.hub, shipper, consignee, actualWeight: 1, ...extra })).body;
  const svcSw = (on: Record<string, boolean>) => h.api('put', `/services/${ids.service}/switches`).send({ is_gst_apply: true, show_in_rate_cal_rate_api: true, show_service_field_from_portal: true, ...on });

  beforeAll(async () => {
    if ((process.env.DOC_LINK_SECRET ?? '').length < 16) process.env.DOC_LINK_SECRET = 'test-doc-link-secret-123';
    h = await bootTestApp();
    app = h.app;
    const [customers, services, hubs, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/hubs'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    const svc = services.body.find((s: any) => s.code === 'MOCK-EXP');
    ids.service = svc.id;
    ids.vendor = svc.vendorId;
    ids.hub = hubs.body.find((x: any) => x.code === 'DEL').id;
    ids.company = companies.body[0].id;
    await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Rahul', email: 'g1.portal@demo.test', password: 'portal-pass-123' });
    portal = await h.login('g1.portal@demo.test', 'portal-pass-123');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('vendor GST applicable: never-saved vendor keeps GST; off = no GST on its bills', async () => {
    expect((await h.api('get', `/vendors/${ids.vendor}/settings`)).body.switches.is_gst_apply).toBe(true);
    const bill = (no: string) => h.api('post', '/purchase-bills').send({ vendorId: ids.vendor, companyId: ids.company, billNo: no, billDate: today(), taxableAmount: 1000, gstAmount: 180, lines: [] });
    const a = await bill('G1/1');
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(Number(a.body.gstAmount)).toBe(180);
    expect((await h.api('put', `/vendors/${ids.vendor}/switches`).send({})).status).toBe(200);
    expect((await h.api('get', `/vendors/${ids.vendor}/settings`)).body.switches.is_gst_apply).toBe(false);
    const b = await bill('G1/2');
    expect(Number(b.body.gstAmount)).toBe(0);
    expect(Number(b.body.total)).toBe(1000);
  });

  it('COD received check on delivery', async () => {
    await svcSw({ enable_cod_recived_ckeck: true });
    const rider = await h.userWithRole('Delivery Boy', 'cod.rider@test.local');
    const cod = await book({ codAmount: 750 });
    const plain = await book();
    const d = (await h.api('post', '/drs').send({ hubId: ids.hub, deliveryBoyId: rider.id, date: new Date().toISOString() })).body;
    await h.api('post', `/drs/${d.id}/scan`).send({ awbNo: cod.awbNo });
    await h.api('post', `/drs/${d.id}/scan`).send({ awbNo: plain.awbNo });
    const out = (await h.api('post', `/drs/${d.id}/dispatch`).send({})).body;
    const ci = out.items.find((i: any) => i.shipment.awbNo === cod.awbNo);
    const pi = out.items.find((i: any) => i.shipment.awbNo === plain.awbNo);
    expect(ci.codDue).toBe(750);
    expect(pi.codDue).toBeNull();
    expect((await h.api('get', '/field/work', rider.token)).body.runs[0].items.find((i: any) => i.id === ci.id).codDue).toBe(750);
    const res = (it: any, body: Record<string, unknown>) => h.api('post', `/drs/${d.id}/items/${it.id}/result`, rider.token).send({ result: 'DELIVERED', receiverName: 'Emma', ...body });
    const no = await res(ci, {});
    expect(no.status).toBe(400);
    expect(no.body.message).toMatch(/COD received/);
    expect((await res(ci, { codCollected: true })).status).toBeLessThan(300);
    expect((await res(pi, {})).status).toBeLessThan(300);
    await svcSw({});
  });

  it('portal: billing history hidden per service, total counts', async () => {
    const s = await book();
    const view = async () => (await h.api('get', `/portal/shipments/${s.awbNo}`, portal)).body;
    expect(Number((await view()).taxableAmount)).toBeGreaterThan(0);
    await svcSw({ do_not_show_billing_history: true });
    const v = await view();
    expect(v.taxableAmount).toBeNull();
    expect(v.freight).toBeNull();
    const list = (await h.api('get', '/portal/shipments', portal)).body.items;
    expect(list.find((x: any) => x.awbNo === s.awbNo).taxableAmount).toBeNull();
    await svcSw({});

    expect((await h.api('get', '/portal/me', portal)).body.totals).toBeNull();
    await h.api('put', `/customers/${ids.customer}/form/switches`).send({ enable_total_docket_report: true, is_gst_apply: true, is_fsc_apply: true });
    const totals = (await h.api('get', '/portal/me', portal)).body.totals;
    expect(Object.values(totals as Record<string, number>).reduce((a, b) => a + b, 0)).toBeGreaterThan(0);
  });

  it('delivered email carries the invoice link with the switch', () => {
    const s = { id: 's1', awbNo: 'A1', status: 'DELIVERED', invoiceId: 'inv1', shipper: {}, consignee: {}, customer: { name: 'C', settings: {} }, service: { name: 'S', settings: {} }, chargeableWeight: 1 };
    expect(shipmentVars(s, 'Co').podUrl).not.toMatch(/Invoice:/);
    const on = { ...s, service: { name: 'S', settings: { switches: { send_vat_invoice_on_email_when_marked_delivered_from_mobile_app: true } } } };
    expect(shipmentVars(on, 'Co').podUrl).toMatch(/Invoice: http/);
    expect(shipmentVars({ ...on, invoiceId: null }, 'Co').podUrl).not.toMatch(/Invoice:/);
  });

  it('invoice link opens the invoice', async () => {
    const companies = (await h.api('get', '/companies')).body;
    const sh = await book();
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, from: today(), to: today(), seriesId: companies[0].series[0].id, shipmentIds: [sh.id] });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    const { docToken } = await import('../src/common/doc-link');
    const r = await h.http.get(`/api/docs/${docToken({ k: 'invoice', i: inv.body.id })}`);
    expect(r.status).toBe(200);
    expect(r.text).toContain(inv.body.invoiceNo);
  });
});

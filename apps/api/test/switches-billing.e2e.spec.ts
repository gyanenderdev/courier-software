/**
 * Booking / billing switches: GST and FSC applicable, credit limit switches,
 * in-scan credit check, edited AWB no., no manifest, e-way bill exemption,
 * portal label print, and older saved switches keeping GST / FSC.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

run('booking and billing switches (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  let clerk: string;
  let prisma: any;
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = (extra: object = {}, token?: string) => h.api('post', '/shipments', token).send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1, ...extra });
  const switches = (on: Record<string, boolean>) => h.api('put', `/customers/${ids.customer}/form/switches`).send(on);

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const { PrismaService } = await import('../src/prisma/prisma.service');
    prisma = app.get(PrismaService);
    const [customers, services, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    const svc = services.body.find((s: any) => s.code === 'MOCK-EXP');
    ids.service = svc.id;
    ids.series = companies.body[0].series[0].id;
    ids.hub = (await h.api('get', '/hubs')).body[0].id;
    clerk = (await h.userWithRole('Data Entry', 'swbill.clerk@test.local')).token;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('a customer whose switches were never saved sees GST / FSC applicable ticked', async () => {
    const form = (await h.api('get', `/customers/${ids.customer}/form`)).body;
    expect(form.switches).toMatchObject({ is_gst_apply: true, is_fsc_apply: true, customer_booking_sms: false });
  });

  it('GST and FSC applicable: off means no GST on the invoice and no FSC on the AWB', async () => {
    const before = (await book()).body;
    expect(Number(before.fuelSurcharge)).toBeGreaterThan(0);
    expect((await switches({ is_gst_apply: false, is_fsc_apply: false })).status).toBe(200);
    const form = (await h.api('get', `/customers/${ids.customer}/form`)).body;
    expect(form.switches).toMatchObject({ is_gst_apply: false, is_fsc_apply: false, _rev: 2 });
    const s = (await book()).body;
    expect(Number(s.fuelSurcharge)).toBe(0);
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, from: today(), to: today(), seriesId: ids.series, shipmentIds: [s.id] });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    const got = (await h.api('get', `/invoices/${inv.body.id}`)).body;
    expect(got.taxMode).toBe('NONE');
    expect(Number(got.cgst) + Number(got.sgst) + Number(got.igst)).toBe(0);
    await switches({ is_gst_apply: true, is_fsc_apply: true });
  });

  it('older saved switches keep GST / FSC and the form shows them ticked', async () => {
    const c = await prisma.customer.findUniqueOrThrow({ where: { id: ids.customer } });
    const st = c.settings as any;
    await prisma.customer.update({ where: { id: ids.customer }, data: { settings: { ...st, switches: { customer_booking_sms: true } } } });
    const form = (await h.api('get', `/customers/${ids.customer}/form`)).body;
    expect(form.switches).toMatchObject({ is_gst_apply: true, is_fsc_apply: true, customer_booking_sms: true });
    expect(Number((await book()).body.fuelSurcharge)).toBeGreaterThan(0);
    await switches({ is_gst_apply: true, is_fsc_apply: true });
  });

  it('credit limit switches: allow, auto hold, block; and the in-scan check', async () => {
    expect((await h.api('patch', `/customers/${ids.customer}`).send({ creditLimit: 100 })).status).toBe(200);
    expect((await book({}, clerk)).status).toBe(400); // billing setting BLOCK
    await switches({ is_gst_apply: true, is_fsc_apply: true, add_docket_credit_breached: true });
    const allowed = await book({}, clerk);
    expect(allowed.status, JSON.stringify(allowed.body)).toBe(201);
    expect(allowed.body.onHold).toBe(false);
    await switches({ is_gst_apply: true, is_fsc_apply: true, add_docket_credit_breached: true, auto_admin_hold_on_credit_limit_breach: true });
    const held = await book({}, clerk);
    expect(held.body.onHold).toBe(true);
    await switches({ is_gst_apply: true, is_fsc_apply: true, auto_admin_hold_on_credit_limit_breach: true, dont_allow_booking_if_credit_limit_breached_cust: true });
    expect((await book({}, clerk)).status).toBe(400);

    await switches({ is_gst_apply: true, is_fsc_apply: true, check_credit_limit_while_inscan: true });
    const clerkInscan = (await h.userWithRole('Operation', 'swbill.ops@test.local')).token;
    const r = await h.api('post', '/shipments/inscan', clerkInscan).send({ awbNo: allowed.body.awbNo });
    expect(r.status, JSON.stringify(r.body)).toBe(400);
    expect(r.body.message).toContain('Credit limit');
    expect((await h.api('post', '/shipments/inscan').send({ awbNo: allowed.body.awbNo })).status).toBe(201); // admin override
    expect((await h.api('patch', `/customers/${ids.customer}`).send({ creditLimit: 0 })).status).toBe(200);
  });

  it('AWB no. can be changed only with the switch on', async () => {
    await switches({ is_gst_apply: true, is_fsc_apply: true });
    const s = (await book()).body;
    expect(s.editAwbNo).toBe(false);
    expect((await h.api('patch', `/shipments/${s.id}`).send({ awbNo: 'NEWNO123' })).status).toBe(400);
    await switches({ is_gst_apply: true, is_fsc_apply: true, enable_edited_awb_no: true });
    expect((await h.api('get', `/shipments/${s.id}`)).body.editAwbNo).toBe(true);
    const r = await h.api('patch', `/shipments/${s.id}`).send({ awbNo: `E${s.awbNo}`.slice(0, 30) });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.awbNo).toBe(`E${s.awbNo}`.slice(0, 30));
    const other = (await book()).body;
    expect((await h.api('patch', `/shipments/${other.id}`).send({ awbNo: r.body.awbNo })).status).toBe(400); // already used
  });

  it('service switch "Do not allow manifest" keeps its AWBs out of bags', async () => {
    const s = (await book()).body;
    expect((await h.api('post', '/shipments/inscan').send({ awbNo: s.awbNo })).status).toBe(201);
    expect((await h.api('put', `/services/${ids.service}/switches`).send({ do_not_allow_to_create_manifest: true })).status).toBe(200);
    const bag = await h.api('post', '/bags').send({ hubId: ids.hub, destination: 'SYD' });
    const scan = await h.api('post', `/bags/${bag.body.id}/scan`).send({ awbNo: s.awbNo });
    expect(scan.status).toBe(400);
    expect(scan.body.message).toContain('not manifested');
    await h.api('put', `/services/${ids.service}/switches`).send({});
  });

  it('portal label print follows the service switch, and the customer switch overrides it', async () => {
    await switches({ is_gst_apply: true, is_fsc_apply: true, hide_label_print_in_awb_entry: true });
    const s = (await book()).body;
    expect(s.hideLabelPrint).toBe(true);
    const { portalLabelAllowed } = await import('../src/portal/portal.module');
    expect(await portalLabelAllowed(prisma, s.id)).toBe(false);
    await switches({ is_gst_apply: true, is_fsc_apply: true, hide_label_print_in_awb_entry: true, ignore_all_setting_and_allow_cust_to_print_label: true });
    expect(await portalLabelAllowed(prisma, s.id)).toBe(true);
    expect((await h.api('get', `/shipments/${s.id}`)).body.hideLabelPrint).toBe(false);
    await switches({ is_gst_apply: true, is_fsc_apply: true });
    await h.api('put', `/services/${ids.service}/switches`).send({ hide_label_print_option_portal: true });
    expect(await portalLabelAllowed(prisma, s.id)).toBe(false);
    await h.api('put', `/services/${ids.service}/switches`).send({});
  });

  it('switch catalog marks the new switches as working', async () => {
    const cat = (await h.api('get', '/party-settings/switches')).body;
    const does = (kind: string, key: string) => cat[kind].find((x: any) => x.key === key)?.does;
    for (const k of ['is_gst_apply', 'is_fsc_apply', 'add_docket_credit_breached', 'calculate_billing_on_actual_weight', 'enable_edited_awb_no', 'create_auto_invoice']) expect(does('customer', k), k).toBeTruthy();
    for (const k of ['chg_wt_per_item', 'calculate_freight_parcel_wise', 'do_not_allow_to_create_manifest', 'do_not_check_eway_bill_validations']) expect(does('service', k), k).toBeTruthy();
  });
});

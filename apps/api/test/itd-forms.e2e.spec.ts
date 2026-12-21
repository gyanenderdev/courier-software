/**
 * ITD Customer / Service / Vendor forms: switches (ITD field names), options, schedules,
 * and the switches that change booking, holds, the portal and outstanding.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TestHarness } from './harness';

describe('ITD customer / service / vendor forms (e2e)', () => {
  let h: TestHarness;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Asha', phone: '9876543210', line1: '12 MG Road', city: 'New Delhi', state: 'Delhi', pincode: '110001', country: 'IN' };
  const consignee = { name: 'Bob', phone: '0298765432', line1: '1 George St', city: 'Sydney', state: 'NSW', pincode: '2000', country: 'AU' };
  const book = (extra: Record<string, unknown> = {}) =>
    h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, contents: 'Shirts', actualWeight: 1, ...extra });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, vendors] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/vendors')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.vendor = vendors.body[0].id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('serves the switch lists with ITD keys', async () => {
    const r = await h.api('get', '/party-settings/switches');
    expect(r.status).toBe(200);
    expect(r.body.customer.length).toBeGreaterThan(150);
    expect(r.body.customer.find((x: any) => x.key === 'do_not_allow_unhold')).toMatchObject({ group: 'Other' });
    expect(r.body.service.find((x: any) => x.key === 'mandate_hs_code_for_this_service')).toBeTruthy();
    expect(r.body.vendor.length).toBeGreaterThan(30);
  });

  it('customer switches, options and schedules save and come back; unknown keys are dropped', async () => {
    const sw = await h.api('put', `/customers/${ids.customer}/form/switches`).send({ customer_booking_sms: true, send_pod_email: true, not_a_switch: true });
    expect(sw.status, JSON.stringify(sw.body)).toBe(200);
    expect(sw.body.switches.customer_booking_sms).toBe(true);
    expect(sw.body.switches.not_a_switch).toBeUndefined();
    const op = await h.api('put', `/customers/${ids.customer}/form/options`).send({ awbNoPrefix: 'dx', checkCreditLimitOn: 'INSCAN', fedexPercent: 12.5 });
    expect(op.status, JSON.stringify(op.body)).toBe(200);
    expect(op.body.options).toMatchObject({ awbNoPrefix: 'DX', checkCreditLimitOn: 'INSCAN', fedexPercent: 12.5 });
    const sc = await h.api('put', `/customers/${ids.customer}/form/schedules`).send({ misEmail: { cycle: 'WEEKLY', day: 'MON', time1: '08:00' }, billing: { cycle: 'FORTNIGHT', time: '22:00' } });
    expect(sc.status, JSON.stringify(sc.body)).toBe(200);
    expect(sc.body.schedules.misEmail).toMatchObject({ cycle: 'WEEKLY', day: 'MON', time1: '08:00' });
    expect((await h.api('put', `/customers/${ids.customer}/form/schedules`).send({ misEmail: { cycle: 'HOURLY' } })).status).toBe(400);
  });

  it('customer switches: AWB prefix, PO required, unhold only by admin, hidden from outstanding', async () => {
    await h.api('put', `/customers/${ids.customer}/form/switches`).send({ is_awb_auto_generate: true, dont_allow_po_number_in_docket_entry_page: true, do_not_allow_unhold: true, dont_show_this_customer_in_outstanding_report: true });
    const noPo = await book();
    expect(noPo.status).toBe(400);
    expect(noPo.body.message).toContain('PO number');
    const s = await book({ poNumber: 'PO-1' });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(s.body.awbNo).toMatch(/^DX\d+/);
    await h.api('post', `/shipments/${s.body.id}/hold`).send({ reason: 'Check docs' });
    const clerk = await h.userWithRole('Supervisor', 'unhold.clerk@test.local');
    const un = await h.api('post', `/shipments/${s.body.id}/unhold`, clerk.token).send({});
    expect(un.status).toBe(400);
    expect(un.body.message).toContain('only be released by an admin');
    expect((await h.api('post', `/shipments/${s.body.id}/unhold`).send({})).status).toBeLessThan(300);
    const out = await h.api('get', '/accounts/outstanding?excludeZero=false');
    expect(out.body.rows.some((r: any) => r.customer.id === ids.customer)).toBe(false);
    await h.api('put', `/customers/${ids.customer}/form/switches`).send({});
  });

  it('service: switches kept on a settings save, HS code mandate, blocked states, AWB copied to forwarding no., hidden in portal', async () => {
    const sw = await h.api('put', `/services/${ids.service}/switches`).send({ mandate_hs_code_for_this_service: true, copy_awb_on_forwording_no_awb_entry: true });
    expect(sw.status, JSON.stringify(sw.body)).toBe(200);
    const st = await h.api('put', `/services/${ids.service}/settings`).send({ blockedStates: 'Tasmania, WA', masterServiceType: 'SELF', defaultShipper: { name: 'Hub DEL', city: 'Delhi' } });
    expect(st.status, JSON.stringify(st.body)).toBe(200);
    expect(st.body).toMatchObject({ blockedStates: ['Tasmania', 'WA'], masterServiceType: 'SELF', switches: { mandate_hs_code_for_this_service: true } });
    const noHs = await book({ items: [{ description: 'Shirt', quantity: 1, unitValue: 10 }] });
    expect(noHs.body.message).toContain('HS code');
    const wa = await book({ consignee: { ...consignee, state: 'WA' }, items: [{ description: 'Shirt', hsCode: '62052000', quantity: 1, unitValue: 10 }] });
    expect(wa.body.message).toContain('cannot be booked to WA');
    const ok = await book({ items: [{ description: 'Shirt', hsCode: '62052000', quantity: 1, unitValue: 10 }] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.forwardingNo).toBe(ok.body.awbNo);
    await h.api('put', `/services/${ids.service}/switches`).send({});
    await h.api('put', `/services/${ids.service}/settings`).send({});
  });

  it('vendor: switches, TAT source and pickup email setup', async () => {
    const st = await h.api('put', `/vendors/${ids.vendor}/settings`).send({ tatSource: 'TAT_MASTER', tatFrom: 'INSCAN', pickupEmail: { to: 'ops@vendor.test', subject: 'Pickup', config: 'OPERATIONS' } });
    expect(st.status, JSON.stringify(st.body)).toBe(200);
    const sw = await h.api('put', `/vendors/${ids.vendor}/switches`).send({ send_pickup_email: true });
    expect(sw.body).toMatchObject({ tatSource: 'TAT_MASTER', pickupEmail: { to: 'ops@vendor.test' }, switches: { send_pickup_email: true } });
    expect((await h.api('put', `/vendors/${ids.vendor}/settings`).send({ pickupEmail: { to: 'not-an-email' } })).status).toBe(400);
  });
});

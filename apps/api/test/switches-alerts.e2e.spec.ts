/**
 * Customer switches drive the alerts: a switched-on alert goes even when its
 * template is off for everybody else, a switched-off one stays quiet, and the
 * new events (pickups, weight change, void, delivery OTP, AWB PDF links) work.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('switch-driven alerts (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Ravi', company: 'Ravi Exports', phone: '9810012345', email: 'ravi@example.test', line1: 'Okhla', city: 'New Delhi', country: 'IN' };
  const consignee = { name: 'Emma Wilson', phone: '+61 412 555 019', email: 'emma@example.test', line1: '18 George St', city: 'Sydney', country: 'AU' };
  const book = async (extra: object = {}) => {
    const r = await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 2, ...extra });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string; awbNo: string };
  };
  const runNow = () => h.api('post', '/notifications/run');
  const outbox = async (qs = '') => (await h.api('get', `/notifications?pageSize=200${qs}`)).body.items as any[];
  const switches = (on: Record<string, boolean>) => h.api('put', `/customers/${ids.customer}/form/switches`).send(on);

  beforeAll(async () => {
    process.env.NOTIFY_EMAIL_DRIVER = 'log';
    process.env.NOTIFY_SMS_DRIVER = 'log';
    process.env.NOTIFY_WHATSAPP_DRIVER = 'log';
    process.env.PUBLIC_API_URL = 'http://api.example.test/api';
    h = await bootTestApp();
    app = h.app;
    const [customers, services, hubs] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/hubs')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.hub = hubs.body.find((x: any) => x.code === 'DEL').id;
    await h.api('patch', `/customers/${ids.customer}`).send({ email: 'accounts@demo.test', phone: '9810099999' });
    await runNow(); // starting point
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('switch on sends an alert whose template is off; switch off silences one that is on', async () => {
    expect((await switches({ consignee_booking_sms: true, send_awb_pdf_on_whatsapp_to_consignee: true, show_reference_no_in_booking_email: true })).status).toBe(200);
    const s = await book({ referenceNo: 'PO-77' });
    ids.ship = s.id;
    await h.api('post', `/tracking/shipments/${s.id}/events`).send({ code: 'DELIVERED', description: 'Delivered', location: 'Sydney' });
    await runNow();
    const list = await outbox(`&shipmentId=${s.id}`);
    const sms = list.find((n) => n.event === 'AWB_BOOKED' && n.channel === 'SMS');
    expect(sms).toMatchObject({ recipient: 'CONSIGNEE', to: '61412555019', status: 'SENT' });
    const doc = list.find((n) => n.event === 'AWB_DOCUMENTS');
    expect(doc).toMatchObject({ channel: 'WHATSAPP', recipient: 'CONSIGNEE' });
    // Delivered email to the customer is on by default, but this customer's switch is off.
    expect(list.find((n) => n.event === 'DELIVERED')).toBeUndefined();

    // The AWB PDF link opens without login and only for this AWB.
    const url = /http:\/\/api\.example\.test\/api(\/docs\/[^\s]+)/.exec(doc.body)![1];
    const pdf = await h.http.get(`/api${url}`);
    expect(pdf.status).toBe(200);
    expect(pdf.text).toContain(s.awbNo);
    expect((await h.http.get(`/api${url.slice(0, -2)}xx`)).status).toBe(404);
  });

  it('hold alerts can be kept from the customer', async () => {
    await switches({ do_not_send_hold_awb_email_to_customer: true });
    const tpl = ((await h.api('get', '/notifications/templates')).body.templates as any[]).find((t) => t.event === 'EXCEPTION' && t.channel === 'EMAIL' && t.recipient === 'CUSTOMER');
    expect(tpl.active).toBe(true);
    const s = await book();
    await h.api('post', `/tracking/shipments/${s.id}/events`).send({ code: 'ON_HOLD', description: 'Address incomplete' });
    await runNow();
    expect((await outbox(`&shipmentId=${s.id}`)).filter((n) => n.event === 'EXCEPTION')).toHaveLength(0);
  });

  it('pickup, weight change and void alerts', async () => {
    await switches({ shipper_pickup_sms: true, send_wt_change_docket: true, send_void_email_to_customer: true });
    const p = await h.api('post', '/pickups').send({ customerId: ids.customer, hubId: ids.hub, contactName: 'Ravi', phone: '9999912345', address: { line1: 'Okhla', city: 'New Delhi' }, pickupDate: new Date().toISOString(), pieces: 2 });
    expect(p.status).toBe(201);
    const s = await book();
    expect((await h.api('patch', `/shipments/${s.id}`).send({ actualWeight: 7 })).status).toBe(200);
    const v = await book();
    expect((await h.api('post', `/shipments/${v.id}/cancel`).send({ reason: 'Customer asked' })).status).toBeLessThan(300);
    await runNow();
    const all = await outbox();
    expect(all.find((n) => n.event === 'PICKUP_REQUESTED')).toMatchObject({ channel: 'SMS', recipient: 'SHIPPER', to: '919999912345' });
    const wt = all.find((n) => n.event === 'WEIGHT_CHANGED' && n.shipmentId === s.id);
    expect(wt.body).toContain('to 7 kg');
    expect(all.find((n) => n.event === 'AWB_VOID' && n.shipmentId === v.id)).toMatchObject({ channel: 'EMAIL', to: 'accounts@demo.test' });
  });

  it('delivery OTP: sent when the AWB goes out, needed to mark it delivered', async () => {
    await switches({ verify_delivery_otp: true, send_consignee_otp_sms: true });
    const rider = await h.userWithRole('Delivery Boy', 'otp.rider@test.local');
    const s = await book();
    const d = (await h.api('post', '/drs').send({ hubId: ids.hub, deliveryBoyId: rider.id, date: new Date().toISOString() })).body;
    await h.api('post', `/drs/${d.id}/scan`).send({ awbNo: s.awbNo });
    const out = (await h.api('post', `/drs/${d.id}/dispatch`).send({})).body;
    const item = out.items[0];
    expect(item.otp).toBeUndefined(); // never shown on screen
    expect(item.otpRequired).toBe(true);
    await runNow();
    const msg = (await outbox(`&shipmentId=${s.id}`)).find((n) => n.event === 'DELIVERY_OTP');
    expect(msg).toMatchObject({ channel: 'SMS', recipient: 'CONSIGNEE' });
    const otp = /OTP (\d{4})/.exec(msg.body)![1];
    const field = await h.api('get', '/field/work', rider.token);
    expect(field.body.runs[0].items[0]).toMatchObject({ otpRequired: true });
    expect(field.body.runs[0].items[0].otp).toBeUndefined();
    const url = `/drs/${d.id}/items/${item.id}/result`;
    expect((await h.api('post', url, rider.token).send({ result: 'DELIVERED', receiverName: 'Emma' })).body.message).toMatch(/OTP/);
    expect((await h.api('post', url, rider.token).send({ result: 'DELIVERED', receiverName: 'Emma', otp: otp === '1234' ? '4321' : '1234' })).body.message).toBe('Wrong delivery OTP');
    expect((await h.api('post', url, rider.token).send({ result: 'DELIVERED', receiverName: 'Emma', otp })).status).toBe(201);
  });

  it('manual AWB PDF email needs its switch', async () => {
    await switches({});
    expect((await h.api('post', `/notifications/awb-pdf/${ids.ship}`).send({ recipients: ['CUSTOMER'] })).status).toBe(400);
    await switches({ manual_docket_pdf_email: true });
    const r = await h.api('post', `/notifications/awb-pdf/${ids.ship}`).send({ recipients: ['CUSTOMER', 'SHIPPER'] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.queued).toBe(2);
  });
});

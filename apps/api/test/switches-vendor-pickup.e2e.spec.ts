/**
 * Pickup vendor switches: customer "Default vendor in pickup request" + vendor
 * pickup email switches send the vendor form's own pickup / cancel emails, and
 * a portal booking raises a pickup request when the service says so.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('vendor pickup and auto pickup switches (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const runNow = () => h.api('post', '/notifications/run');
  const outbox = async () => (await h.api('get', '/notifications?pageSize=200')).body.items as any[];

  beforeAll(async () => {
    process.env.NOTIFY_EMAIL_DRIVER = 'log';
    h = await bootTestApp();
    app = h.app;
    const [customers, services, vendors, hubs] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/vendors'), h.api('get', '/hubs')]);
    ids.customer = customers.body.items[0].id;
    const svc = services.body.find((s: any) => s.code === 'MOCK-EXP');
    ids.service = svc.id;
    ids.vendor = vendors.body[0].id;
    ids.hub = hubs.body[0].id;
    await runNow(); // starting point
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('emails the pickup vendor on request and cancel, as the vendor switches say', async () => {
    expect((await h.api('put', `/customers/${ids.customer}/form/options`).send({ pickupVendorId: ids.vendor })).status).toBe(200);
    await h.api('put', `/customers/${ids.customer}/form/switches`).send({ is_gst_apply: true, is_fsc_apply: true, pickup_vendor_request: true });
    expect((await h.api('put', `/vendors/${ids.vendor}/settings`).send({ email: 'ops@vendor.test', pickupEmail: { subject: 'Pickup {{pickupNo}} for {{customerName}}' } })).status).toBe(200);
    expect((await h.api('put', `/vendors/${ids.vendor}/switches`).send({ send_pickup_email_on_pickuprequest_create: true, send_cancel_pickup_email: true })).status).toBe(200);

    const p = await h.api('post', '/pickups').send({ customerId: ids.customer, hubId: ids.hub, contactName: 'Ravi', phone: '9999912345', address: { line1: 'Okhla', city: 'New Delhi' }, pickupDate: new Date().toISOString(), pieces: 2 });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    await runNow();
    const req = (await outbox()).find((n) => n.event === 'VENDOR_PICKUP_REQUESTED');
    expect(req).toMatchObject({ channel: 'EMAIL', recipient: 'VENDOR', to: 'ops@vendor.test' });
    expect(req.subject).toContain(p.body.pickupNo);

    expect((await h.api('post', `/pickups/${p.body.id}/cancel`).send({ reason: 'Customer not ready' })).status).toBe(201);
    await runNow();
    expect((await outbox()).find((n) => n.event === 'VENDOR_PICKUP_CANCELLED')).toMatchObject({ to: 'ops@vendor.test' });

    // vendor switch off: nothing more
    await h.api('put', `/vendors/${ids.vendor}/switches`).send({});
    const before = (await outbox()).filter((n) => n.recipient === 'VENDOR').length;
    await h.api('post', '/pickups').send({ customerId: ids.customer, hubId: ids.hub, contactName: 'Ravi', phone: '9999912345', address: { line1: 'Okhla', city: 'New Delhi' }, pickupDate: new Date().toISOString(), pieces: 1 });
    await runNow();
    expect((await outbox()).filter((n) => n.recipient === 'VENDOR').length).toBe(before);
  });

  it('portal booking raises a pickup request when the service switch is on', async () => {
    await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Rahul', email: 'pick.portal@demo.test', password: 'portal-pass-123' });
    const portal = await h.login('pick.portal@demo.test', 'portal-pass-123');
    await h.api('put', `/services/${ids.service}/switches`).send({ by_default_pickup_for_all_awbs: true });
    const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
    const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
    const b = await h.api('post', '/portal/shipments', portal).send({ serviceId: ids.service, shipper, consignee, actualWeight: 2, contents: 'Shirts' });
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    const staff = (await h.api('get', `/shipments/${b.body.awbNo}`)).body;
    expect(staff.pickupRequestId).toBeTruthy();
    await h.api('put', `/services/${ids.service}/switches`).send({});
  });
});

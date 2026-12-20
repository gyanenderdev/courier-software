/**
 * Field app: /field/work returns only the logged-in person's open pickups and
 * deliveries, and the existing result / POD endpoints work with field logins.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const JPG = Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==', 'base64');

run('field app (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  let picker: { id: string; token: string };
  let rider: { id: string; token: string };
  let other: { id: string; token: string };

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, hubs] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/hubs')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.hub = hubs.body.find((x: any) => x.code === 'DEL').id;
    picker = await h.userWithRole('Pick Up Boy', 'field.pick@test.local');
    rider = await h.userWithRole('Delivery Boy', 'field.rider@test.local');
    other = await h.userWithRole('Delivery Boy', 'field.other@test.local');

    const p = await h.api('post', '/pickups').send({ customerId: ids.customer, hubId: ids.hub, contactName: 'Ravi', phone: '9999999999', address: { line1: 'Okhla', city: 'New Delhi' }, pickupDate: new Date().toISOString(), pieces: 2 });
    ids.pickup = p.body.id;
    expect((await h.api('post', '/pickup-sheets').send({ hubId: ids.hub, assignedToId: picker.id, date: new Date().toISOString(), pickupIds: [p.body.id] })).status).toBe(201);

    const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', country: 'IN' };
    const consignee = { name: 'Jo', phone: '+61400000000', line1: '1 St', city: 'Sydney', country: 'AU' };
    const a = (await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1, paymentMode: 'TOPAY' })).body;
    const b = (await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1 })).body;
    ids.awbA = a.awbNo;
    const d = await h.api('post', '/drs').send({ hubId: ids.hub, deliveryBoyId: rider.id, date: new Date().toISOString() });
    ids.drs = d.body.id;
    await h.api('post', `/drs/${d.body.id}/scan`).send({ awbNo: a.awbNo });
    await h.api('post', `/drs/${d.body.id}/scan`).send({ awbNo: b.awbNo });
    expect((await h.api('post', `/drs/${d.body.id}/dispatch`).send({})).body.status).toBe('OUT');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('gives each person only their own work', async () => {
    const pw = await h.api('get', '/field/work', picker.token);
    expect(pw.status).toBe(200);
    expect(pw.body).toMatchObject({ canPickup: true, canDeliver: false, summary: { pickupsOpen: 1, deliveriesOpen: 0 } });
    expect(pw.body.sheets[0].pickups[0]).toMatchObject({ id: ids.pickup, status: 'ASSIGNED', phone: '9999999999' });

    const rw = await h.api('get', '/field/work', rider.token);
    expect(rw.body).toMatchObject({ canPickup: false, canDeliver: true, canUploadPod: true, summary: { deliveriesOpen: 2, delivered: 0 } });
    const item = rw.body.runs[0].items.find((i: any) => i.shipment.awbNo === ids.awbA);
    expect(item.shipment.paymentMode).toBe('TOPAY');
    expect(item).not.toHaveProperty('podPath');
    ids.itemA = item.id;
    ids.itemB = rw.body.runs[0].items.find((i: any) => i.id !== item.id).id;

    const ow = await h.api('get', '/field/work', other.token);
    expect(ow.body.runs).toEqual([]);
    expect((await h.api('post', `/drs/${ids.drs}/items/${ids.itemA}/result`, other.token).send({ result: 'DELIVERED', receiverName: 'Jo' })).status).toBe(404);
  });

  it('records field results and the POD photo', async () => {
    expect((await h.api('post', `/pickups/${ids.pickup}/result`, picker.token).send({ status: 'PICKED', pieces: 2, awbNos: [] })).status).toBe(201);
    expect((await h.api('get', '/field/work', picker.token)).body.summary).toMatchObject({ pickupsOpen: 0, pickupsDone: 1 });

    expect((await h.api('post', `/drs/${ids.drs}/items/${ids.itemA}/result`, rider.token).send({ result: 'DELIVERED', receiverName: 'Jo Smith', relation: 'Self' })).status).toBe(201);
    let w = (await h.api('get', '/field/work', rider.token)).body;
    expect(w.summary).toMatchObject({ delivered: 1, podMissing: 1 });
    const pod = await h.http.post(`/api/drs/${ids.drs}/items/${ids.itemA}/pod`).set('Authorization', `Bearer ${rider.token}`).attach('file', JPG, 'pod.jpg');
    expect(pod.status, JSON.stringify(pod.body)).toBe(201);
    expect((await h.api('post', `/drs/${ids.drs}/items/${ids.itemB}/result`, rider.token).send({ result: 'UNDELIVERED', reason: 'Premises closed' })).status).toBe(201);
    w = (await h.api('get', '/field/work', rider.token)).body;
    expect(w.summary).toMatchObject({ deliveriesOpen: 0, delivered: 1, undelivered: 1, podMissing: 0 });
    expect(w.runs[0].items.find((i: any) => i.id === ids.itemA).hasPod).toBe(true);
    expect((await h.api('get', `/shipments/${ids.awbA}`)).body.status).toBe('DELIVERED');
  });

  it('needs a login', async () => {
    expect((await h.http.get('/api/field/work')).status).toBe(401);
  });
});

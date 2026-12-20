/**
 * Field cash: to-pay / pickup cash entered from the phone (safe to re-send),
 * the day report, the hand-over to the office and the office's count.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('field cash and day report (e2e)', () => {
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
    picker = await h.userWithRole('Pick Up Boy', 'cash.pick@test.local');
    rider = await h.userWithRole('Delivery Boy', 'cash.rider@test.local');
    other = await h.userWithRole('Delivery Boy', 'cash.other@test.local');

    const p = await h.api('post', '/pickups').send({ customerId: ids.customer, hubId: ids.hub, contactName: 'Ravi', phone: '9999999999', address: { line1: 'Okhla', city: 'New Delhi' }, pickupDate: new Date().toISOString(), pieces: 3 });
    ids.pickup = p.body.id;
    await h.api('post', '/pickup-sheets').send({ hubId: ids.hub, assignedToId: picker.id, date: new Date().toISOString(), pickupIds: [p.body.id] });

    const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', country: 'IN' };
    const consignee = { name: 'Jo', phone: '+61400000000', line1: '1 St', city: 'Sydney', country: 'AU' };
    const a = (await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1, paymentMode: 'TOPAY' })).body;
    const b = (await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 2, paymentMode: 'TOPAY' })).body;
    ids.awbA = a.awbNo;
    const d = await h.api('post', '/drs').send({ hubId: ids.hub, deliveryBoyId: rider.id, date: new Date().toISOString() });
    ids.drs = d.body.id;
    await h.api('post', `/drs/${d.body.id}/scan`).send({ awbNo: a.awbNo });
    await h.api('post', `/drs/${d.body.id}/scan`).send({ awbNo: b.awbNo });
    await h.api('post', `/drs/${d.body.id}/dispatch`).send({});
    const items = (await h.api('get', '/field/work', rider.token)).body.runs[0].items;
    ids.itemA = items.find((i: any) => i.shipment.awbNo === a.awbNo).id;
    ids.itemB = items.find((i: any) => i.shipment.awbNo === b.awbNo).id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('saves cash once, even when the phone sends it twice', async () => {
    await h.api('post', `/drs/${ids.drs}/items/${ids.itemA}/result`, rider.token).send({ result: 'DELIVERED', receiverName: 'Jo' });
    await h.api('post', `/drs/${ids.drs}/items/${ids.itemB}/result`, rider.token).send({ result: 'DELIVERED', receiverName: 'Jo' });
    const entry = { clientRef: 'cash-ref-000001', kind: 'TOPAY', mode: 'CASH', amount: 1180, drsItemId: ids.itemA };
    const first = await h.api('post', '/field/cash', rider.token).send(entry);
    expect(first.status, JSON.stringify(first.body)).toBe(201);
    expect(first.body.awbNo).toBe(ids.awbA);
    const again = await h.api('post', '/field/cash', rider.token).send(entry);
    expect(again.body.id).toBe(first.body.id);
    // A second entry for the same delivery is refused; someone else's run is not found.
    expect((await h.api('post', '/field/cash', rider.token).send({ ...entry, clientRef: 'cash-ref-000002' })).status).toBe(400);
    expect((await h.api('post', '/field/cash', other.token).send({ ...entry, clientRef: 'cash-ref-000003' })).status).toBe(404);
    expect((await h.api('post', '/field/cash', rider.token).send({ clientRef: 'cash-ref-000004', kind: 'OTHER', mode: 'UPI', amount: 200, note: 'Extra packing' })).status).toBe(201);

    const w = (await h.api('get', '/field/work', rider.token)).body;
    expect(Number(w.summary.cashInHand)).toBe(1180);
    expect(w.runs[0].items.find((i: any) => i.id === ids.itemA).cash).toMatchObject({ mode: 'CASH' });
  });

  it('shows the day report and hands cash over to the office', async () => {
    let day = (await h.api('get', '/field/day', rider.token)).body;
    expect(day.summary).toMatchObject({ delivered: 2, toPayDelivered: 2, toPayMissingCash: 1, cash: '1180', upi: '200', inHand: '1180' });
    expect(day.deliveries.find((x: any) => x.id === ids.itemB)).toMatchObject({ cashEntered: false });

    expect((await h.api('post', '/field/handover', other.token).send({})).status).toBe(400);
    const ho = await h.api('post', '/field/handover', rider.token).send({ remarks: 'Evening' });
    expect(ho.status, JSON.stringify(ho.body)).toBe(201);
    expect(ho.body).toMatchObject({ status: 'PENDING', entries: 1 });
    expect(Number(ho.body.amount)).toBe(1180);
    // Handed-over cash cannot be removed from the phone any more.
    expect((await h.api('delete', '/field/cash/cash-ref-000001', rider.token)).status).toBe(400);
    expect((await h.api('post', '/field/handover', rider.token).send({})).status).toBe(400);

    day = (await h.api('get', '/field/day', rider.token)).body;
    expect(day.summary).toMatchObject({ handedOver: '1180', inHand: '0' });
    expect(day.handovers[0].status).toBe('PENDING');
    ids.handover = ho.body.id;
  });

  it('lets the office count the cash and see every staff member', async () => {
    // Field staff cannot see the office report or confirm hand-overs.
    expect((await h.api('get', '/field/cash-report', rider.token)).status).toBe(403);
    expect((await h.api('post', `/field/handovers/${ids.handover}/receive`, rider.token).send({ receivedAmt: 1180 })).status).toBe(403);

    // Short without a remark is refused; with one it is marked SHORT.
    expect((await h.api('post', `/field/handovers/${ids.handover}/receive`).send({ receivedAmt: 1100 })).status).toBe(400);
    const r = await h.api('post', `/field/handovers/${ids.handover}/receive`).send({ receivedAmt: 1100, remarks: '80 short, will pay tomorrow' });
    expect(r.body.status).toBe('SHORT');
    expect((await h.api('post', `/field/handovers/${ids.handover}/receive`).send({ receivedAmt: 1180 })).status).toBe(400);

    await h.api('post', `/pickups/${ids.pickup}/result`, picker.token).send({ status: 'PICKED', pieces: 3, awbNos: [] });
    expect((await h.api('post', '/field/cash', picker.token).send({ clientRef: 'cash-ref-000010', kind: 'PICKUP', amount: 500, pickupId: ids.pickup })).status).toBe(201);

    const rep = (await h.api('get', '/field/cash-report')).body;
    const rr = rep.rows.find((x: any) => x.userId === rider.id);
    expect(rr).toMatchObject({ delivered: 2, toPayMissingCash: 1, cash: '1180', upi: '200', handedOver: '1180', received: '1100', short: '80', inHand: '0' });
    expect(rep.rows.find((x: any) => x.userId === picker.id)).toMatchObject({ pickups: 1, cash: '500', inHand: '500' });
    expect(rep.totals).toMatchObject({ cash: '1680', inHand: '500' });
    expect(rep.pending).toEqual([]);

    const staff = (await h.api('get', `/field/cash-report/${picker.id}/day`)).body;
    expect(staff.summary).toMatchObject({ pickupsDone: 1, pickupPieces: 3, cash: '500' });

    const csv = await h.api('get', '/field/cash-report.csv');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('SHORT');
    expect(csv.text).toContain('IN HAND');
  });
});

/** All AWB list filters + export, pickup request / sheet extras, invoice lock. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

run('AWB filters, pickups, invoice lock (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Ravi Kumar', phone: '9811122233', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = (extra: Record<string, unknown> = {}) =>
    h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 4, contents: 'Shirts', ...extra });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, hubs, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/hubs'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.hub = hubs.body[0].id;
    ids.series = companies.body[0].series[0].id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('filters the AWB list the ITD way and exports CSV', async () => {
    const a = await book({ referenceNo: 'REF-ALPHA', docType: 'DOX' });
    const b = await book({ consignee: { ...consignee, name: 'Maria Lopez', city: 'Melbourne', pincode: '3000' }, contents: 'Spare parts' });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    expect(b.status, JSON.stringify(b.body)).toBe(201);
    ids.awbA = a.body.awbNo;
    ids.awbB = b.body.awbNo;
    const get = async (q: string) => (await h.api('get', `/shipments?${q}`)).body.items.map((s: any) => s.awbNo);

    expect(await get('referenceNo=ref-alpha')).toEqual([ids.awbA]);
    expect(await get('consigneeName=maria')).toEqual([ids.awbB]);
    expect(await get('destCity=melbourne')).toEqual([ids.awbB]);
    expect(await get('contents=spare')).toEqual([ids.awbB]);
    expect(await get(`awbFrom=${ids.awbA}&awbTo=${ids.awbA}`)).toEqual([ids.awbA]);
    const asc = await get(`awbFrom=${ids.awbA}&awbTo=${ids.awbB}&sort=awb_asc`);
    expect(asc).toEqual([...asc].sort());
    expect(await get('shipperPhone=9811122233&inscanned=false')).toEqual(expect.arrayContaining([ids.awbA, ids.awbB]));
    expect(await get(`createdFrom=${istToday()}&createdTo=${istToday()}&delivered=true`)).toEqual([]);
    expect((await h.api('get', '/shipments?sort=bogus')).status).toBe(400);

    const csv = await h.api('get', '/shipments/export.csv?consigneeName=maria');
    expect(csv.status).toBe(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain(ids.awbB);
    expect(csv.text).not.toContain(ids.awbA);
  });

  it('pickup request keeps token / PO / boxes, can be edited, and the sheet keeps route and vehicle', async () => {
    const address = { line1: 'Plot 4, Okhla Ph 2', city: 'New Delhi', pincode: '110020' };
    const p = await h.api('post', '/pickups').send({
      customerId: ids.customer, hubId: ids.hub, contactName: 'Ravi', phone: '9811122233', address, pickupDate: istToday(),
      tokenNo: 'TK-77', poNumber: 'PO-9', serviceCode: 'MOCK-EXP',
      boxes: [{ length: 40, breadth: 30, height: 20, weight: 5, count: 2 }, { length: 10, breadth: 10, height: 10, weight: 1.5, count: 1 }],
    });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect(p.body.pieces).toBe(3);
    expect(Number(p.body.weight)).toBe(11.5);
    expect(p.body.tokenNo).toBe('TK-77');

    const list = await h.api('get', '/pickups?q=TK-77');
    expect(list.body.map((x: any) => x.id)).toEqual([p.body.id]);

    const e = await h.api('patch', `/pickups/${p.body.id}`).send({ poNumber: 'PO-10', boxes: [{ length: 40, breadth: 30, height: 20, weight: 6, count: 4 }] });
    expect(e.status, JSON.stringify(e.body)).toBe(200);
    expect(e.body.poNumber).toBe('PO-10');
    expect(e.body.pieces).toBe(4);
    expect(Number(e.body.weight)).toBe(24);

    const staff = await h.api('get', '/staff');
    const s = await h.api('post', '/pickup-sheets').send({ hubId: ids.hub, assignedToId: staff.body[0].id, controllerId: staff.body[0].id, date: istToday(), pickupIds: [p.body.id], routeName: 'South Delhi', vehicleNo: 'DL1LX1234' });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const sheet = await h.api('get', `/pickup-sheets/${s.body.id}`);
    expect(sheet.body.routeName).toBe('South Delhi');
    expect(sheet.body.vehicleNo).toBe('DL1LX1234');
    expect(sheet.body.controller.id).toBe(staff.body[0].id);
    // Assigned now: no more edits
    expect((await h.api('patch', `/pickups/${p.body.id}`).send({ poNumber: 'X' })).status).toBe(400);
  });

  it('a locked invoice freezes its AWBs until it is unlocked', async () => {
    const today = istToday();
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, from: today, to: today, seriesId: ids.series });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    expect(inv.body.locked).toBe(false);
    const ship = (await h.api('get', `/shipments/${ids.awbA}`)).body;
    expect((await h.api('patch', `/shipments/${ship.id}`).send({ remarks: 'open invoice' })).status).toBe(200);

    const all = await h.api('post', '/invoices/lock-all').send({});
    expect(all.status).toBe(201);
    expect(all.body.locked).toBeGreaterThanOrEqual(1);
    expect((await h.api('get', `/invoices/${inv.body.id}`)).body.locked).toBe(true);
    const blocked = await h.api('patch', `/shipments/${ship.id}`).send({ remarks: 'locked now' });
    expect(blocked.status).toBe(403);
    expect(blocked.body.message).toContain('locked');

    expect((await h.api('post', `/invoices/${inv.body.id}/unlock`).send({})).status).toBe(400); // reason needed
    const un = await h.api('post', `/invoices/${inv.body.id}/unlock`).send({ reason: 'fix remarks' });
    expect(un.status, JSON.stringify(un.body)).toBe(201);
    expect(un.body.locked).toBe(false);
    expect((await h.api('patch', `/shipments/${ship.id}`).send({ remarks: 'fixed' })).status).toBe(200);
    expect((await h.api('post', `/invoices/${inv.body.id}/lock`)).body.locked).toBe(true);
  });
});

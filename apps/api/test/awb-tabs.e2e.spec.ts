/**
 * ITD AWB edit-page tabs: attachments, comments (internal / shared with the
 * customer), POD upload from the office and Clone with reason.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const PDF = Buffer.from('%PDF-1.4\n%test\n');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);

run('AWB tabs: attachments, comments, POD, clone (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  let clerk: string;
  let portal: string;
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    const s = await h.api('post', '/shipments').send({
      customerId: ids.customer, serviceId: ids.service, shipper, consignee, referenceNo: 'REF-1', poNumber: 'PO-9', remarks: 'Handle with care',
      boxes: [{ length: 30, breadth: 20, height: 10, weight: 2, count: 2 }],
      items: [{ description: 'Cotton shirts', hsCode: '62052000', quantity: 5, unitValue: 10, countryOfOrigin: 'IN' }],
      declaredValue: 50, currency: 'USD', mawbNo: '176-12345675', ewayBillNo: '123456789012',
    });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    ids.awb = s.body.id;
    ids.awbNo = s.body.awbNo;
    const c = await h.userWithRole('Data Entry', 'tabs.clerk@test.local');
    clerk = c.token;
    await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Tabs portal', email: 'tabs@portal.test', password: 'portal-pass-123' });
    portal = await h.login('tabs@portal.test', 'portal-pass-123');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('uploads, lists, downloads and removes attachments', async () => {
    const up = await h.api('post', `/shipments/${ids.awb}/attachments`).field('kind', 'INVOICE').field('visibleToCustomer', 'true').attach('file', PDF, 'inv.pdf');
    expect(up.status, JSON.stringify(up.body)).toBe(201);
    expect(up.body.rows[0]).toMatchObject({ kind: 'INVOICE', name: 'inv.pdf', visibleToCustomer: true });
    expect(up.body.rows[0].path).toBeUndefined();
    ids.shared = up.body.rows[0].id;

    const hidden = await h.api('post', `/shipments/${ids.awb}/attachments`, clerk).field('kind', 'KYC').attach('file', JPG, 'kyc.jpg');
    expect(hidden.status).toBe(201);
    ids.hidden = hidden.body.rows.find((r: any) => r.kind === 'KYC').id;

    // only real PDF / JPG / PNG files
    const bad = await h.api('post', `/shipments/${ids.awb}/attachments`).attach('file', Buffer.from('<html>'), 'x.pdf');
    expect(bad.status).toBe(400);
    expect((await h.api('post', `/shipments/${ids.awb}/attachments`).field('kind', 'BOGUS').attach('file', PDF, 'a.pdf')).status).toBe(400);

    const dl = await h.api('get', `/shipments/${ids.awb}/attachments/${ids.shared}`).buffer(true);
    expect(dl.status).toBe(200);
    expect(dl.headers['content-type']).toMatch(/pdf/);

    // the clerk may remove their own upload, not someone else's
    expect((await h.api('delete', `/shipments/${ids.awb}/attachments/${ids.shared}`, clerk)).status).toBe(403);
    const del = await h.api('delete', `/shipments/${ids.awb}/attachments/${ids.hidden}`, clerk);
    expect(del.status).toBe(200);
    expect(del.body.rows.map((r: any) => r.id)).toEqual([ids.shared]);
    const hist = await h.api('get', `/shipments/${ids.awb}/history`);
    expect(hist.body.rows.map((r: any) => r.action)).toEqual(expect.arrayContaining(['attachment_add', 'attachment_remove']));
  });

  it('keeps internal comments and private files away from the customer', async () => {
    await h.api('post', `/shipments/${ids.awb}/attachments`).field('kind', 'PHOTO').attach('file', JPG, 'staff.jpg');
    await h.api('post', `/shipments/${ids.awb}/comments`, clerk).send({ text: 'Customer called, wants Friday delivery' });
    await h.api('post', `/shipments/${ids.awb}/comments`).send({ text: 'Your shipment is with customs', internal: false });
    expect((await h.api('post', `/shipments/${ids.awb}/comments`).send({ text: 'x' })).status).toBe(400);

    const staff = await h.api('get', `/shipments/${ids.awb}/comments`, clerk);
    expect(staff.body.rows).toHaveLength(2);
    expect(staff.body.rows[1]).toMatchObject({ internal: true, by: 'Data Entry' });

    const pc = await h.api('get', `/portal/shipments/${ids.awbNo}/comments`, portal);
    expect(pc.status).toBe(200);
    expect(pc.body.rows.map((r: any) => r.text)).toEqual(['Your shipment is with customs']);
    // a customer reply is never internal
    const reply = await h.api('post', `/portal/shipments/${ids.awbNo}/comments`, portal).send({ text: 'Thanks, noted', internal: true });
    expect(reply.body.rows[0]).toMatchObject({ text: 'Thanks, noted', internal: false });

    const pa = await h.api('get', `/portal/shipments/${ids.awbNo}/attachments`, portal);
    expect(pa.body.rows.map((r: any) => r.name)).toEqual(['inv.pdf']);
    const staffOnly = (await h.api('get', `/shipments/${ids.awb}/attachments`)).body.rows.find((r: any) => r.name === 'staff.jpg');
    expect((await h.api('get', `/portal/shipments/${ids.awbNo}/attachments/${staffOnly.id}`, portal)).status).toBe(404);
    expect((await h.api('get', `/portal/shipments/${ids.awbNo}/attachments/${ids.shared}`, portal)).status).toBe(200);
  });

  it('clones with a reason: same details, new number, fresh price, one-off numbers left out', async () => {
    expect((await h.api('post', `/shipments/${ids.awb}/clone`).send({})).status).toBe(400);
    const c = await h.api('post', `/shipments/${ids.awb}/clone`, clerk).send({ reason: 'Customer sent a second carton' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(c.body.awbNo).not.toBe(ids.awbNo);
    expect(c.body).toMatchObject({ clonedFromId: ids.awb, cloneReason: 'Customer sent a second carton', referenceNo: 'REF-1', poNumber: 'PO-9', remarks: 'Handle with care', status: 'BOOKED', pieces: 2 });
    expect(c.body.mawbNo).toBeNull();
    expect(c.body.ewayBillNo).toBeNull();
    expect(c.body.boxes).toHaveLength(1);
    expect(c.body.boxes[0].count).toBe(2);
    expect(c.body.items[0]).toMatchObject({ description: 'Cotton shirts', hsCode: '62052000', countryOfOrigin: 'IN' });
    expect(c.body.consignee).toMatchObject({ name: 'John Smith', city: 'Sydney' });
    const hist = await h.api('get', `/shipments/${ids.awb}/history`);
    expect(hist.body.rows.find((r: any) => r.action === 'clone').detail).toMatchObject({ newAwbNo: c.body.awbNo });

    const noBoxes = await h.api('post', `/shipments/${ids.awb}/clone`).send({ reason: 'Same consignee, new parcel', copyBoxes: false });
    expect(noBoxes.status, JSON.stringify(noBoxes.body)).toBe(201);
    expect(noBoxes.body.boxes).toHaveLength(0);
    expect(Number(noBoxes.body.actualWeight)).toBeGreaterThan(0);
  });

  it('uploads POD from the office and can close the AWB as delivered', async () => {
    const early = await h.api('post', `/shipments/${ids.awb}/pod`).attach('file', JPG, 'pod.jpg');
    expect(early.status).toBe(400);
    expect(JSON.stringify(early.body)).toMatch(/not delivered/);
    expect((await h.api('post', `/shipments/${ids.awb}/pod`, clerk).field('markDelivered', 'true').attach('file', JPG, 'pod.jpg')).status).toBe(403);
    const future = new Date(Date.now() + 86_400_000).toISOString();
    expect((await h.api('post', `/shipments/${ids.awb}/pod`).field('markDelivered', 'true').field('deliveredAt', future).attach('file', JPG, 'pod.jpg')).status).toBe(400);

    const before = new Date(Date.now() - 86_400_000).toISOString();
    const tooEarly = await h.api('post', `/shipments/${ids.awb}/pod`).field('markDelivered', 'true').field('deliveredAt', before).attach('file', JPG, 'pod.jpg');
    expect(JSON.stringify(tooEarly.body)).toMatch(/before the booking/);

    const at = new Date().toISOString();
    const ok = await h.api('post', `/shipments/${ids.awb}/pod`).field('markDelivered', 'true').field('receiverName', 'Mary').field('deliveredAt', at).attach('file', JPG, 'pod.jpg');
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body).toMatchObject({ status: 'DELIVERED', receiverName: 'Mary' });
    expect(ok.body.podPath).toMatch(/^pod\//);
    expect(new Date(ok.body.deliveredAt).toISOString()).toBe(at);
    expect(ok.body.events.find((e: any) => e.code === 'DELIVERED')).toMatchObject({ code: 'DELIVERED', description: 'Delivered, received by Mary' });
    expect((await h.api('get', `/shipments/${ids.awb}/pod`)).status).toBe(200);

    // replacing the POD on a delivered AWB needs no tick
    const again = await h.api('post', `/shipments/${ids.awb}/pod`).attach('file', PDF, 'pod.pdf');
    expect(again.status).toBe(201);
    expect(again.body.events.filter((e: any) => e.code === 'DELIVERED')).toHaveLength(1);
  });
});

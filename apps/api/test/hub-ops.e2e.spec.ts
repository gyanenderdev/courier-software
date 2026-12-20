/**
 * Phase 2 flows: pickup -> pickup sheet -> result, CSV bulk import,
 * hub-to-hub transfer with receive, DRS with delivery result and POD upload,
 * and field-staff visibility.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
// 1x1 PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

run('hub operations (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const awbs: string[] = [];

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, hubs] = await Promise.all([h.api('get', '/customers'), h.api('get', '/hubs')]);
    ids.customer = customers.body.items[0].id;
    ids.del = hubs.body.find((x: any) => x.code === 'DEL').id;
    ids.bom = hubs.body.find((x: any) => x.code === 'BOM').id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('imports AWBs from CSV, reporting bad rows without stopping', async () => {
    const tpl = await h.api('get', '/shipments/import/template');
    expect(tpl.status).toBe(200);
    const [header, sample] = tpl.text.replace(/^\uFEFF/, '').split('\r\n');
    const row = (awb: string) => sample.replace('"",', `"${awb}",`).replace('"HPL-FEDEX-IP"', '"MOCK-EXP"');
    const bad = sample.replace('"C0001"', '"NOPE"');
    const csv = [header, row('IMP001'), row('IMP002'), bad, row('IMP003')].join('\r\n');

    const dry = await h.api('post', '/shipments/import').send({ csv, dryRun: true });
    expect(dry.body).toMatchObject({ total: 4, ok: 3, failed: 1, dryRun: true });
    expect((await h.api('get', '/shipments/IMP001')).status).toBe(404);

    const r = await h.api('post', '/shipments/import').send({ csv });
    expect(r.status).toBe(201);
    expect(r.body.ok).toBe(3);
    expect(r.body.results[2]).toMatchObject({ row: 4, ok: false });
    expect(r.body.results[2].error).toContain('Unknown customer code');
    awbs.push('IMP001', 'IMP002', 'IMP003');
  });

  it('runs a pickup through a pickup sheet; the pickup boy only sees his own', async () => {
    const boy = await h.userWithRole('Pick Up Boy', 'pickup@test.local', { hubIds: [ids.del] });
    const other = await h.userWithRole('Pick Up Boy', 'pickup2@test.local');
    const p = await h.api('post', '/pickups').send({
      customerId: ids.customer, hubId: ids.del, contactName: 'Ravi', phone: '9999999999',
      address: { line1: 'Okhla', city: 'New Delhi' }, pickupDate: new Date().toISOString(), pieces: 3,
    });
    expect(p.status).toBe(201);
    expect(p.body.pickupNo).toMatch(/^PU\d{6}\d{4}$/);

    const sheet = await h.api('post', '/pickup-sheets').send({ hubId: ids.del, assignedToId: boy.id, date: new Date().toISOString(), pickupIds: [p.body.id] });
    expect(sheet.status).toBe(201);
    // can't put the same pickup on a second sheet
    expect((await h.api('post', '/pickup-sheets').send({ hubId: ids.del, assignedToId: boy.id, date: new Date().toISOString(), pickupIds: [p.body.id] })).status).toBe(400);

    expect((await h.api('get', '/pickups', boy.token)).body).toHaveLength(1);
    expect((await h.api('get', '/pickups', other.token)).body).toHaveLength(0);
    expect((await h.api('get', `/pickups/${p.body.id}`, other.token)).status).toBe(404);
    expect((await h.api('post', '/pickups', boy.token).send({})).status).toBe(403);

    expect((await h.api('post', `/pickup-sheets/${sheet.body.id}/close`).send({})).status).toBe(400); // result missing
    const done = await h.api('post', `/pickups/${p.body.id}/result`, boy.token).send({ status: 'PICKED', awbNos: ['imp001'] });
    expect(done.status).toBe(201);
    expect(done.body.status).toBe('PICKED');
    expect((await h.api('get', '/shipments/IMP001')).body.status).toBe('PICKED_UP');
    expect((await h.api('post', `/pickup-sheets/${sheet.body.id}/close`).send({})).body.closed).toBe(true);
  });

  it('transfers AWBs from DEL to BOM and receives them with a shortage', async () => {
    const t = await h.api('post', '/transfers').send({ fromHubId: ids.del, toHubId: ids.bom, vehicleNo: 'DL01AB1234' });
    expect(t.status).toBe(201);
    for (const a of awbs) expect((await h.api('post', `/transfers/${t.body.id}/scan`).send({ awbNo: a })).status).toBe(201);
    expect((await h.api('post', `/transfers/${t.body.id}/scan`).send({ awbNo: 'IMP001' })).status).toBe(400); // twice
    expect((await h.api('post', `/transfers/${t.body.id}/dispatch`).send({})).body.status).toBe('DISPATCHED');

    const incoming = await h.api('get', '/transfers?incoming=true');
    expect(incoming.body.map((x: any) => x.id)).toContain(t.body.id);

    const bomOps = await h.userWithRole('Operation', 'ops-bom@test.local', { hubIds: [ids.bom] });
    const delOps = await h.userWithRole('Operation', 'ops-del@test.local', { hubIds: [ids.del] });
    expect((await h.api('post', `/transfers/${t.body.id}/receive`, delOps.token).send({ awbNo: 'IMP001' })).status).toBe(403);
    expect((await h.api('post', `/transfers/${t.body.id}/receive`, bomOps.token).send({ awbNo: 'IMP001' })).status).toBe(201);
    expect((await h.api('post', `/transfers/${t.body.id}/receive`, bomOps.token).send({ awbNo: 'IMP002' })).status).toBe(201);
    const closed = await h.api('post', `/transfers/${t.body.id}/close-short`, bomOps.token).send({});
    expect(closed.body.status).toBe('RECEIVED');
    expect(closed.body.remarks).toContain('Short: IMP003');

    const s = await h.api('get', '/shipments/IMP001');
    expect(s.body.hub.code).toBe('BOM');
    expect(s.body.status).toBe('IN_SCANNED');
  });

  it('delivers via DRS with POD; failed delivery goes on hold', async () => {
    const boy = await h.userWithRole('Delivery Boy', 'delivery@test.local');
    const d = await h.api('post', '/drs').send({ hubId: ids.bom, deliveryBoyId: boy.id, date: new Date().toISOString() });
    expect(d.status).toBe(201);
    await h.api('post', `/drs/${d.body.id}/scan`).send({ awbNo: 'IMP001' });
    const withTwo = await h.api('post', `/drs/${d.body.id}/scan`).send({ awbNo: 'IMP002' });
    expect(withTwo.body.items).toHaveLength(2);
    // not allowed on a second open DRS
    const d2 = await h.api('post', '/drs').send({ hubId: ids.bom, deliveryBoyId: boy.id, date: new Date().toISOString() });
    expect((await h.api('post', `/drs/${d2.body.id}/scan`).send({ awbNo: 'IMP001' })).status).toBe(400);

    // delivery boy can't add AWBs or dispatch
    expect((await h.api('post', `/drs/${d.body.id}/dispatch`, boy.token).send({})).status).toBe(403);
    expect((await h.api('post', `/drs/${d.body.id}/dispatch`).send({})).body.status).toBe('OUT');
    expect((await h.api('get', '/shipments/IMP001')).body.status).toBe('OUT_FOR_DELIVERY');

    const mine = await h.api('get', '/drs', boy.token);
    expect(mine.body.map((x: any) => x.id).sort()).toEqual([d.body.id, d2.body.id].sort());
    const items = (await h.api('get', `/drs/${d.body.id}`, boy.token)).body.items;
    const i1 = items.find((i: any) => i.shipment.awbNo === 'IMP001');
    const i2 = items.find((i: any) => i.shipment.awbNo === 'IMP002');

    // POD before delivery result is refused; a non-image is refused
    const early = await h.http.post(`/api/drs/${d.body.id}/items/${i1.id}/pod`).set('Authorization', `Bearer ${boy.token}`).attach('file', PNG, 'pod.png');
    expect(early.status).toBe(400);
    expect((await h.api('post', `/drs/${d.body.id}/items/${i1.id}/result`, boy.token).send({ result: 'DELIVERED', receiverName: 'J Smith', relation: 'Self' })).status).toBe(201);
    const fake = await h.http.post(`/api/drs/${d.body.id}/items/${i1.id}/pod`).set('Authorization', `Bearer ${boy.token}`).attach('file', Buffer.from('<script>x</script>'), 'pod.png');
    expect(fake.status).toBe(400);
    const pod = await h.http.post(`/api/drs/${d.body.id}/items/${i1.id}/pod`).set('Authorization', `Bearer ${boy.token}`).attach('file', PNG, 'pod.png');
    expect(pod.status).toBe(201);

    expect((await h.api('post', `/drs/${d.body.id}/close`, boy.token).send({})).status).toBe(400); // IMP002 pending
    await h.api('post', `/drs/${d.body.id}/items/${i2.id}/result`, boy.token).send({ result: 'UNDELIVERED', reason: 'Door locked' });
    expect((await h.api('post', `/drs/${d.body.id}/close`, boy.token).send({})).body.status).toBe('CLOSED');

    const s1 = await h.api('get', '/shipments/IMP001');
    expect(s1.body.status).toBe('DELIVERED');
    expect(s1.body.receiverName).toBe('J Smith');
    const file = await h.api('get', '/shipments/IMP001/pod');
    expect(file.status).toBe(200);
    expect(file.headers['content-type']).toBe('image/png');
    expect((await h.api('get', '/shipments/IMP002')).body.status).toBe('ON_HOLD');
    const pub = await h.http.get('/api/tracking/public/IMP001');
    expect(pub.body.events[0].description).toContain('Delivered to J Smith');
  });
});

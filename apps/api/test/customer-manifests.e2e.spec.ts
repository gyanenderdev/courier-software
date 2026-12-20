/** ITD Customer Incoming Transfer Manifest: portal makes it, hub receives it by scan (in-scans the AWBs). */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('Customer incoming manifests (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  let token: string;
  const ids: Record<string, string> = {};
  const awbs: string[] = [];
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const c = await h.api('post', '/customers').send({ code: 'CMAN1', name: 'Manifest Customer', state: 'Delhi' });
    ids.customer = c.body.id;
    const other = await h.api('post', '/customers').send({ code: 'CMAN2', name: 'Other Customer', state: 'Delhi' });
    ids.other = other.body.id;
    const services = await h.api('get', '/services');
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    for (const [cust, n] of [[ids.customer, 3], [ids.other, 1]] as const) {
      for (let i = 0; i < n; i++) {
        const s = await h.api('post', '/shipments').send({ customerId: cust, serviceId: ids.service, shipper, consignee, actualWeight: 2 + i, pieces: 1 });
        expect(s.status, JSON.stringify(s.body)).toBe(201);
        awbs.push(s.body.awbNo);
      }
    }
    await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Man Portal', email: 'man.portal@test.local', password: 'portal-pass-123' });
    token = await h.login('man.portal@test.local', 'portal-pass-123');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('customer makes a manifest from their own open AWBs only', async () => {
    const avail = await h.api('get', '/portal/manifests/available', token);
    expect(avail.body.map((s: any) => s.awbNo).sort()).toEqual(awbs.slice(0, 3).sort());
    const bad = await h.api('post', '/portal/manifests', token).send({ awbNos: [awbs[0], awbs[3]] });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain(awbs[3]);
    const m = await h.api('post', '/portal/manifests', token).send({ awbNos: [awbs[0], awbs[1]], bags: 1 });
    expect(m.status, JSON.stringify(m.body)).toBe(201);
    expect(m.body.manifestNo).toMatch(/^CM\d{6}\d{3}$/);
    expect(m.body.items).toHaveLength(2);
    ids.manifest = m.body.id;
    // AWBs on a live manifest can't go on another one
    expect((await h.api('post', '/portal/manifests', token).send({ awbNos: [awbs[0]] })).status).toBe(400);
    expect((await h.api('get', '/portal/manifests/available', token)).body.map((s: any) => s.awbNo)).toEqual([awbs[2]]);
    const list = await h.api('get', '/portal/manifests', token);
    expect(list.body).toHaveLength(1);
    expect(list.body[0]).toMatchObject({ awbs: 2, parcels: 2, weight: 5, received: 0, status: 'SUBMITTED' });
  });

  it('hub receives by scan: in-scans the AWB, PARTIAL then RECEIVED; staff list filters', async () => {
    const r1 = await h.api('post', `/customer-manifests/${ids.manifest}/receive`).send({ awbNo: awbs[0].toLowerCase(), weight: 2.4 });
    expect(r1.status, JSON.stringify(r1.body)).toBe(201);
    expect(r1.body.status).toBe('PARTIAL');
    const s = await h.api('get', `/shipments/${awbs[0]}`);
    expect(s.body.status).toBe('IN_SCANNED');
    expect(Number(s.body.inScanWeight)).toBe(2.4);
    expect((await h.api('post', `/customer-manifests/${ids.manifest}/receive`).send({ awbNo: awbs[0] })).status).toBe(400);
    expect((await h.api('post', `/customer-manifests/${ids.manifest}/receive`).send({ awbNo: awbs[2] })).status).toBe(400);
    // can't cancel once something is received
    expect((await h.api('post', `/portal/manifests/${ids.manifest}/cancel`, token)).status).toBe(400);
    const all = await h.api('post', `/customer-manifests/${ids.manifest}/receive-all`);
    expect(all.body.status).toBe('RECEIVED');
    expect(all.body.items.every((i: any) => i.receivedAt)).toBe(true);
    const byAwb = await h.api('get', `/customer-manifests?awbNo=${awbs[1]}&customerId=${ids.customer}`);
    expect(byAwb.body.map((m: any) => m.id)).toEqual([ids.manifest]);
    expect((await h.api('get', '/customer-manifests?status=SUBMITTED')).body.some((m: any) => m.id === ids.manifest)).toBe(false);
    const csv = await h.api('get', '/customer-manifests/export.csv');
    expect(csv.text).toContain('No of Parcels');
  });

  it('cancel frees the AWBs; other customers cannot see the manifest; portal switch closes it', async () => {
    const m = await h.api('post', '/portal/manifests', token).send({ awbNos: [awbs[2]] });
    const c = await h.api('post', `/portal/manifests/${m.body.id}/cancel`, token);
    expect(c.body.status).toBe('CANCELLED');
    expect((await h.api('get', '/portal/manifests/available', token)).body.map((s: any) => s.awbNo)).toEqual([awbs[2]]);
    await h.api('post', `/customers/${ids.other}/portal-users`).send({ name: 'Other', email: 'other.man@test.local', password: 'portal-pass-123' });
    const t2 = await h.login('other.man@test.local', 'portal-pass-123');
    expect((await h.api('get', `/portal/manifests/${ids.manifest}`, t2)).status).toBe(404);
    await h.api('put', `/customers/${ids.customer}/form/portal`).send({ allowBooking: false });
    expect((await h.api('post', '/portal/manifests', token).send({ awbNos: [awbs[2]] })).status).toBe(403);
    await h.api('put', `/customers/${ids.customer}/form/portal`).send({});
  });
});

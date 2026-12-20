/** ITD Split AWB: parts with their own PC no., bagged / manifested separately, and the Split AWB report. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

run('Split AWB (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  let awb = '';
  const shipper = { name: 'Ravi', phone: '9811122233', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'Split Receiver', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, hubs] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/hubs')]);
    ids.customer = customers.body.items[0].id;
    const svc = services.body.find((s: any) => s.code === 'MOCK-EXP');
    ids.service = svc.id;
    ids.vendor = svc.vendorId;
    ids.hub = hubs.body.find((x: any) => x.code === 'DEL').id;
    const r = await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, hubId: ids.hub, shipper, consignee, actualWeight: 9, pieces: 3, contents: 'Machine parts' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    awb = r.body.awbNo;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('splits an AWB into parts and checks pieces', async () => {
    const bad = await h.api('post', `/shipments/${awb}/split`).send({ parts: [{ pieces: 1, weight: 3 }, { pieces: 1, weight: 3 }] });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain('2 pieces');
    const r = await h.api('post', `/shipments/${awb}/split`).send({ parts: [{ pieces: 2, weight: 6, forwardingNo: 'FWD-P1' }, { pieces: 1, weight: 3 }] });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.parts.map((p: any) => p.pcNo)).toEqual([`${awb}-1`, `${awb}-2`]);
    const p = await h.api('patch', `/shipments/${awb}/parts/2`).send({ forwardingNo: 'FWD-P2' });
    expect(p.status).toBe(200);
    expect(p.body.parts[1].forwardingNo).toBe('FWD-P2');
    // pieces / weight can't change on a split AWB
    const s = (await h.api('get', `/shipments/${awb}`)).body;
    const upd = await h.api('patch', `/shipments/${s.id}`).send({ actualWeight: 12 });
    expect(upd.status).toBe(400);
  });

  it('bags parts separately: whole AWB scan refused, partial manifest, then full', async () => {
    expect((await h.api('post', '/shipments/inscan').send({ awbNo: awb, weight: 9 })).status).toBeLessThan(300);
    const b1 = (await h.api('post', '/bags').send({ hubId: ids.hub, destination: 'SYD' })).body;
    const b2 = (await h.api('post', '/bags').send({ hubId: ids.hub, destination: 'SYD' })).body;
    const whole = await h.api('post', `/bags/${b1.id}/scan`).send({ awbNo: awb });
    expect(whole.status).toBe(400);
    expect(whole.body.message).toContain(`${awb}-1`);

    const s1 = await h.api('post', `/bags/${b1.id}/scan`).send({ awbNo: `${awb}-1` });
    expect(s1.status, JSON.stringify(s1.body)).toBe(201);
    expect(s1.body.parts.map((p: any) => p.pcNo)).toEqual([`${awb}-1`]);
    expect((await h.api('post', `/bags/${b1.id}/scan`).send({ awbNo: `${awb}-1` })).status).toBe(400);
    expect((await h.api('get', `/shipments/${awb}`)).body.status).toBe('BAGGED');
    // a bagged part blocks un-splitting
    expect((await h.api('delete', `/shipments/${awb}/split`)).status).toBe(400);

    const c1 = await h.api('post', `/bags/${b1.id}/close`).send({});
    expect(Number(c1.body.weight)).toBe(6);
    const m1 = (await h.api('post', '/manifests').send({ hubId: ids.hub, vendorId: ids.vendor, runNo: 'RUN-SPL-1' })).body;
    expect((await h.api('post', `/manifests/${m1.id}/bags`).send({ bagNo: b1.bagNo })).status).toBe(201);
    expect((await h.api('post', `/manifests/${m1.id}/close`).send({})).status).toBe(201);
    let s = (await h.api('get', `/shipments/${awb}`)).body;
    expect(s.status).toBe('BAGGED'); // only partly manifested
    const list = (await h.api('get', `/manifests?awbNo=${awb}`)).body.find((x: any) => x.id === m1.id);
    expect(list).toMatchObject({ awbCount: 1, pieces: 2, actualWeight: 6 });
    expect((await h.api('get', `/manifests/${m1.id}/export.csv`)).text).toContain(`${awb}-1`);

    // unmanifested report still lists it while part 2 is off a manifest
    const un = (await h.api('get', `/fixed-reports/unmanifested?from=${today()}&to=${today()}&awb=${awb}`)).body;
    expect(un.rows.length).toBe(1);

    await h.api('post', `/bags/${b2.id}/scan`).send({ awbNo: `${awb}/2` });
    await h.api('post', `/bags/${b2.id}/close`).send({});
    const m2 = (await h.api('post', '/manifests').send({ hubId: ids.hub, vendorId: ids.vendor, runNo: 'RUN-SPL-2' })).body;
    await h.api('post', `/manifests/${m2.id}/bags`).send({ bagNo: b2.bagNo });
    expect((await h.api('post', `/manifests/${m2.id}/close`).send({})).status).toBe(201);
    s = (await h.api('get', `/shipments/${awb}`)).body;
    expect(s.status).toBe('MANIFESTED');
    expect((await h.api('get', `/fixed-reports/unmanifested?from=${today()}&to=${today()}&awb=${awb}`)).body.rows.length).toBe(0);

    expect((await h.api('post', `/manifests/${m1.id}/dispatch`).send({})).status).toBe(201);
    s = (await h.api('get', `/shipments/${awb}`)).body;
    expect(s.status).toBe('IN_TRANSIT');
    expect(s.events.some((e: any) => e.description.includes(`${awb}-1 departed`))).toBe(true);
  });

  it('Split AWB report lists each part with run no., bag and forwarding no.', async () => {
    const r = await h.api('get', `/fixed-reports/split-awb?from=${today()}&to=${today()}&awb=${awb}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const col = (l: string) => r.body.columns.findIndex((c: any) => c.label === l);
    expect(r.body.rows.map((x: any) => x[col('Part no.')])).toEqual([`${awb}-1`, `${awb}-2`]);
    expect(r.body.rows[0][col('Run no.')]).toBe('RUN-SPL-1');
    expect(r.body.rows[1][col('Forwarding no.')]).toBe('FWD-P2');
    expect(r.body.rows[0][col('Master AWB no.')]).toBe(awb);
    expect(r.body.rows[0][col('Consignee')]).toBe('Split Receiver');
    const byRun = (await h.api('get', `/fixed-reports/split-awb?from=${today()}&to=${today()}&manifest=RUN-SPL-2&dest=au`)).body;
    expect(byRun.rows.map((x: any) => x[col('Part no.')])).toEqual([`${awb}-2`]);
    const byMfDate = (await h.api('get', `/fixed-reports/split-awb?from=${today()}&to=${today()}&options=byManifestDate&awb=FWD-P1`)).body;
    expect(byMfDate.rows.length).toBe(1);
  });
});

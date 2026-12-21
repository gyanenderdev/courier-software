/**
 * Customer switches for new portal pages: "Show KYC page in customer portal after
 * login" (portal KYC, staff verify / reject, booking waits for KYC) and "Show duty
 * option in portal" (portal booking may choose DAP / DDP).
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const PDF = Buffer.from('%PDF-1.4\n%test\n');

run('portal KYC and duty option switches (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  let portal: string;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const sw = (on: Record<string, boolean>) => h.api('put', `/customers/${ids.customer}/form/switches`).send(on);
  const book = (extra: Record<string, unknown> = {}) => h.api('post', '/portal/shipments', portal).send({ serviceId: ids.service, shipper, consignee, actualWeight: 1, ...extra });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Rahul', email: 'kyc.portal@demo.test', password: 'portal-pass-123' });
    portal = await h.login('kyc.portal@demo.test', 'portal-pass-123');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('switch off: no KYC asked, no duty option, incoterm ignored', async () => {
    const me = (await h.api('get', '/portal/me', portal)).body;
    expect(me.kycRequired).toBe(false);
    expect(me.features.dutyOption).toBe(false);
    const r = await book({ incoterm: 'DDP' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const s = await app.get(PrismaService).shipment.findFirstOrThrow({ where: { awbNo: r.body.awbNo }, select: { incoterm: true } });
    expect(s.incoterm).not.toBe('DDP');
  });

  it('KYC switch: portal asks for KYC, booking waits, staff verify', async () => {
    expect((await sw({ show_kyc_after_login: true, show_duty_option_in_portal: true })).status).toBe(200);
    expect((await h.api('get', '/portal/me', portal)).body.kycRequired).toBe(true);
    expect((await book()).status).toBe(403);

    const noFile = await h.api('post', '/portal/kyc', portal).send({ type: 'PAN', number: 'ABCDE1234F' });
    expect(noFile.status).toBe(400);
    const bad = await h.api('post', '/portal/kyc', portal).field('type', 'PAN').field('number', '1234').attach('file', PDF, 'pan.pdf');
    expect(bad.status).toBe(400);
    const ok = await h.api('post', '/portal/kyc', portal).field('type', 'PAN').field('number', 'abcde1234f').attach('file', PDF, 'pan.pdf');
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.kyc).toMatchObject({ type: 'PAN', number: 'ABCDE1234F', status: 'SUBMITTED', hasDoc: true });
    expect(ok.body.kyc.docPath).toBeUndefined();
    expect((await h.api('get', '/portal/me', portal)).body.kycRequired).toBe(false);

    // a customer master save with settings keeps the KYC
    const cur = (await h.api('get', `/customers/${ids.customer}`)).body;
    expect((await h.api('patch', `/customers/${ids.customer}`).send({ settings: { ...(cur.settings ?? {}), kyc: undefined } })).status).toBe(200);

    const staff = (await h.api('get', `/customers/${ids.customer}/kyc`)).body;
    expect(staff.kyc.status).toBe('SUBMITTED');
    expect((await h.api('get', `/customers/${ids.customer}/kyc/doc`)).status).toBe(200);
    expect((await h.api('get', `/customers/${ids.customer}/kyc`, portal)).status).toBe(403);

    expect((await h.api('post', `/customers/${ids.customer}/kyc/review`).send({ status: 'REJECTED' })).status).toBe(400);
    expect((await h.api('post', `/customers/${ids.customer}/kyc/review`).send({ status: 'REJECTED', note: 'Photo not clear' })).status).toBe(201);
    const after = (await h.api('get', '/portal/kyc', portal)).body;
    expect(after).toMatchObject({ required: true, kyc: { status: 'REJECTED', note: 'Photo not clear' } });

    // send again with the old document, then staff verify
    expect((await h.api('post', '/portal/kyc', portal).send({ type: 'PAN', number: 'ABCDE1234F' })).status).toBe(201);
    expect((await h.api('post', `/customers/${ids.customer}/kyc/review`).send({ status: 'VERIFIED' })).status).toBe(201);
    expect((await h.api('post', '/portal/kyc', portal).send({ type: 'PAN', number: 'ABCDE1234F' })).status).toBe(400);
  });

  it('duty option switch: portal booking keeps the DDP choice', async () => {
    expect((await h.api('get', '/portal/me', portal)).body.features.dutyOption).toBe(true);
    const r = await book({ incoterm: 'DDP' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const s = await app.get(PrismaService).shipment.findFirstOrThrow({ where: { awbNo: r.body.awbNo }, select: { incoterm: true } });
    expect(s.incoterm).toBe('DDP');
  });
});

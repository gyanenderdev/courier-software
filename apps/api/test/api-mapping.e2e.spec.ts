/**
 * Phase 45: carrier API mapping screen. Codes per DOX / non-DOX / envelope,
 * credentials set/missing (names only, never values), test connection.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('carrier API mapping (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    h = await bootTestApp();
    const services = await h.api('get', '/services');
    ids.mock = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    const v = await h.api('post', '/vendors').send({ code: 'HPLMAP', name: 'HPL map test', carrierCode: 'hpl' });
    const s = await h.api('post', '/services').send({ code: 'HPL-MAP', name: 'HPL FedEx IP', vendorId: v.body.id, credentialProfile: 'HPL_MAPTEST' });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    ids.hpl = s.body.id;
    process.env.CARRIER_HPL_MAPTEST_PASSWORD = 'very-secret-value';
  });
  afterAll(async () => {
    delete process.env.CARRIER_HPL_MAPTEST_PASSWORD;
    await h?.app.close();
  });

  it('lists every service with adapter, codes and credential status', async () => {
    const r = await h.api('get', '/carriers/mapping');
    expect(r.status).toBe(200);
    const mock = r.body.find((x: any) => x.serviceId === ids.mock);
    expect(mock.adapter.code).toBe('mock');
    expect(mock.credentials.ready).toBe(true);
    const hpl = r.body.find((x: any) => x.serviceId === ids.hpl);
    expect(hpl.credentials).toMatchObject({ profile: 'HPL_MAPTEST', ready: false, present: ['CARRIER_HPL_MAPTEST_PASSWORD'] });
    expect(hpl.credentials.missing).toContain('CARRIER_HPL_MAPTEST_USERNAME');
    expect(hpl.effective.NDOX).toEqual({ code: 'HPL-MAP', from: 'Service code' });
    expect(JSON.stringify(r.body)).not.toContain('very-secret-value');
  });

  it('edits codes and profile, keeping other settings', async () => {
    await h.api('put', `/services/${ids.hpl}/settings`).send({ notes: 'keep me' });
    const r = await h.api('put', `/carriers/mapping/${ids.hpl}`).send({ carrierServiceCode: 'IP', apiDoxCode: 'IPD', apiEnvelopeCode: 'ENV' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.effective.DOX.code).toBe('IPD');
    expect(r.body.effective.ENVELOPE.code).toBe('ENV');
    expect(r.body.effective.NDOX).toEqual({ code: 'IP', from: 'Carrier product code' });
    expect(r.body.credentialProfile).toBe('HPL_MAPTEST'); // untouched
    expect((await h.api('get', `/services/${ids.hpl}/settings`)).body.notes).toBe('keep me');
    const cleared = await h.api('put', `/carriers/mapping/${ids.hpl}`).send({ apiEnvelopeCode: '' });
    expect(cleared.body.apiEnvelopeCode).toBeNull();
    expect(cleared.body.effective.ENVELOPE.code).toBe('IPD');
    expect((await h.api('put', `/carriers/mapping/${ids.hpl}`).send({ credentialProfile: 'bad-name' })).status).toBe(400);
  });

  it('test connection: missing credentials, mock OK', async () => {
    const bad = await h.api('post', `/carriers/mapping/${ids.hpl}/test`);
    expect(bad.status).toBe(200);
    expect(bad.body.ok).toBe(false);
    expect(bad.body.message).toMatch(/CARRIER_HPL_MAPTEST_USERNAME/);
    const ok = await h.api('post', `/carriers/mapping/${ids.mock}/test`);
    expect(ok.body).toMatchObject({ ok: true });
  });

  it('booking sends the DOX / envelope code', async () => {
    const companies = await h.api('get', '/companies');
    const c = await h.api('post', '/customers').send({ code: 'MAP01', name: 'Map Cust', billingCompanyId: companies.body[0].id });
    await h.api('put', `/carriers/mapping/${ids.mock}`).send({ apiNonDoxCode: 'MOCKN', apiDoxCode: 'MOCKD' });
    const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', country: 'IN' };
    const consignee = { name: 'Jo', phone: '+61400000000', line1: '1 St', city: 'Sydney', country: 'AU' };
    const s = await h.api('post', '/shipments').send({ customerId: c.body.id, serviceId: ids.mock, shipper, consignee, actualWeight: 0.3, docType: 'DOX' });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const svc = h.app.get((await import('../src/carriers/carriers.service')).CarriersService);
    const row = await h.app.get((await import('../src/prisma/prisma.service')).PrismaService).service.findUniqueOrThrow({ where: { id: ids.mock }, include: { vendor: true } });
    expect(svc.apiCodeFor(row, 'DOX', 0.3)).toBe('MOCKD');
    expect(svc.apiCodeFor(row, 'NDOX', 3)).toBe('MOCKN');
  });

  it('needs services permission', async () => {
    expect((await h.api('get', '/carriers/mapping', 'none')).status).toBeGreaterThanOrEqual(401);
  });
});

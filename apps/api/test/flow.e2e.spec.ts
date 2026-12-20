/**
 * End-to-end flow against a real PostgreSQL database (TEST_DATABASE_URL):
 * booking -> carrier (mock) -> in-scan -> bag -> manifest -> tracking -> invoice,
 * plus role checks. All tables of the *_test database are emptied at the start.
 */
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { execSync } from 'node:child_process';
import { Client } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const DB = process.env.TEST_DATABASE_URL;
const run = DB ? describe : describe.skip;

run('courier flow (e2e)', () => {
  let app: INestApplication;
  let http: ReturnType<typeof request>;
  let admin = '';
  const ids: Record<string, string> = {};

  const api = (method: 'get' | 'post' | 'patch', path: string, token = admin) =>
    (http as any)[method](`/api${path}`).set('Authorization', `Bearer ${token}`);

  beforeAll(async () => {
    process.env.DATABASE_URL = DB;
    process.env.JWT_SECRET = 'test-secret-test-secret';
    process.env.CARRIER_MOCK_ENABLED = 'true';
    process.env.TRACKING_POLL_MINUTES = '0';
    const env = { ...process.env, DATABASE_URL: DB, SEED_ADMIN_EMAIL: 'admin@test.local', SEED_ADMIN_PASSWORD: 'admin-password-1' };
    // Safety: only ever wipe a database whose name ends in _test.
    const dbName = new URL(DB!).pathname.slice(1);
    if (!dbName.endsWith('_test')) throw new Error(`TEST_DATABASE_URL must point at a *_test database (got ${dbName})`);
    execSync('npx prisma migrate deploy', { env, stdio: 'pipe' });
    const pg = new Client({ connectionString: DB });
    await pg.connect();
    const { rows } = await pg.query(`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`);
    await pg.query(`TRUNCATE ${rows.map((r) => `"${r.tablename}"`).join(', ')} CASCADE`);
    await pg.end();
    execSync('npx tsx prisma/seed.ts --demo', { env, stdio: 'pipe' });

    const { AppModule } = await import('../src/app.module');
    const { PrismaErrorFilter } = await import('../src/common/prisma-error.filter');
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new PrismaErrorFilter());
    await app.init();
    http = request(app.getHttpServer()) as any;

    const login = await http.post('/api/auth/login').send({ email: 'admin@test.local', password: 'admin-password-1' });
    expect(login.status).toBe(201);
    admin = login.body.accessToken;

    const [customers, services, hubs, vendors, companies] = await Promise.all([
      api('get', '/customers'), api('get', '/services'), api('get', '/hubs'), api('get', '/vendors'), api('get', '/companies'),
    ]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.hub = hubs.body[0].id;
    ids.vendor = vendors.body.find((v: any) => v.code === 'MOCK').id;
    ids.series = companies.body[0].series[0].id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('rejects bad login and missing token', async () => {
    expect((await http.post('/api/auth/login').send({ email: 'admin@test.local', password: 'wrong' })).status).toBe(401);
    expect((await http.get('/api/shipments')).status).toBe(401);
  });

  it('quotes a rate', async () => {
    const r = await api('post', '/rates/quote').send({ customerId: ids.customer, serviceId: ids.service, destCountry: 'AU', actualWeight: 2.2 });
    expect(r.status).toBe(201);
    // 2.5 kg: 1400 + 4 x 350 = 2800, FSC 20% = 560
    expect(Number(r.body[0].sale.freight)).toBe(2800);
    expect(Number(r.body[0].sale.fuelSurcharge)).toBe(560);
    expect(Number(r.body[0].purchase.freight)).toBe(2000);
  });

  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', state: 'NSW', pincode: '2000', country: 'AU' };

  it('books an AWB, pushes it to the carrier and serves the label', async () => {
    const r = await api('post', '/shipments').send({
      customerId: ids.customer, serviceId: ids.service, hubId: ids.hub, shipper, consignee,
      boxes: [{ length: 40, breadth: 30, height: 20, weight: 3 }], // vol 4.8 -> 5 kg
      items: [{ description: 'Cotton shirts', hsCode: '6205', quantity: 10, unitValue: 500 }],
      declaredValue: 5000, contents: 'Cotton shirts', bookWithCarrier: true,
    });
    expect(r.status).toBe(201);
    expect(r.body.carrierError).toBeUndefined();
    expect(r.body.awbNo).toMatch(/^CC\d{8}$/);
    expect(Number(r.body.chargeableWeight)).toBe(5);
    expect(r.body.forwardingNo).toMatch(/^MOCK/);
    ids.awb = r.body.awbNo;
    ids.ship = r.body.id;
    const label = await api('get', `/shipments/${ids.ship}/label`);
    expect(label.status).toBe(200);
    expect(label.headers['content-type']).toContain('application/pdf');
  });

  it('does not allow a duplicate manual AWB number', async () => {
    const r = await api('post', '/shipments').send({ awbNo: ids.awb, customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1 });
    expect(r.status).toBe(400);
  });

  it('refuses to bag before in-scan, then bags, manifests and dispatches', async () => {
    const bag = await api('post', '/bags').send({ hubId: ids.hub, destination: 'SYD' });
    expect(bag.status).toBe(201);
    expect((await api('post', `/bags/${bag.body.id}/scan`).send({ awbNo: ids.awb })).status).toBe(400);

    const scan = await api('post', '/shipments/inscan').send({ awbNo: ids.awb, weight: 6.1 });
    expect(scan.status).toBe(201);
    expect(scan.body.status).toBe('IN_SCANNED');
    expect(Number(scan.body.chargeableWeight)).toBe(6.5); // heavier scale weight re-rated

    expect((await api('post', `/bags/${bag.body.id}/scan`).send({ awbNo: ids.awb })).status).toBe(201);
    expect((await api('post', `/bags/${bag.body.id}/close`).send({})).body.status).toBe('CLOSED');

    const m = await api('post', '/manifests').send({ hubId: ids.hub, vendorId: ids.vendor, flightNo: 'QF2', mawbNo: '081-12345675' });
    expect(m.status).toBe(201);
    expect((await api('post', `/manifests/${m.body.id}/bags`).send({ bagNo: bag.body.bagNo })).status).toBe(201);
    expect((await api('post', `/manifests/${m.body.id}/close`).send({})).body.status).toBe('CLOSED');
    expect((await api('post', `/manifests/${m.body.id}/dispatch`).send({})).body.status).toBe('DISPATCHED');
    const csv = await api('get', `/manifests/${m.body.id}/export.csv`);
    expect(csv.text).toContain(ids.awb);

    const s = await api('get', `/shipments/${ids.awb}`);
    expect(s.body.status).toBe('IN_TRANSIT');
  });

  it('syncs carrier tracking without duplicating events, and shows public tracking', async () => {
    const first = await api('post', '/tracking/sync').send({});
    expect(first.body.newEvents).toBe(2);
    const again = await api('post', '/tracking/sync').send({});
    expect(again.body.newEvents).toBe(0);
    await api('post', `/tracking/shipments/${ids.ship}/events`).send({ code: 'DELIVERED', description: 'Delivered, signed by J SMITH', location: 'SYDNEY' });
    const pub = await http.get(`/api/tracking/public/${ids.awb}`);
    expect(pub.status).toBe(200);
    expect(pub.body.status).toBe('DELIVERED');
    expect(pub.body.freight).toBeUndefined();
  });

  it('invoices unbilled AWBs with GST, then cancels and releases them', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const period = { customerId: ids.customer, from: today, to: today };
    const pv = await api('post', '/invoices/preview').send(period);
    expect(pv.body.shipments).toHaveLength(1);
    const inv = await api('post', '/invoices').send({ ...period, seriesId: ids.series });
    expect(inv.status).toBe(201);
    expect(inv.body.invoiceNo).toBe('DEMO/26-27/00001');
    // same state (Delhi) -> CGST + SGST
    expect(Number(inv.body.cgst)).toBeGreaterThan(0);
    expect(Number(inv.body.igst)).toBe(0);
    expect(Number(inv.body.total)).toBeCloseTo(Number(inv.body.taxableAmount) * 1.18, 1);
    expect((await api('post', '/invoices').send({ ...period, seriesId: ids.series })).status).toBe(400); // nothing left
    // invoiced AWB is locked for weight changes
    expect((await api('patch', `/shipments/${ids.ship}`).send({ actualWeight: 9 })).status).toBe(400);
    const html = await api('get', `/invoices/${inv.body.id}/print`);
    expect(html.text).toContain('DEMO/26-27/00001');
    const c = await api('post', `/invoices/${inv.body.id}/cancel`).send({ reason: 'wrong period' });
    expect(c.body.status).toBe('CANCELLED');
    expect((await api('get', `/shipments/${ids.ship}`)).body.invoice).toBeNull();
  });

  it('hides vendor and purchase data from a Data Entry user and blocks invoicing', async () => {
    const roles = await api('get', '/roles');
    const role = roles.body.find((r: any) => r.name === 'Data Entry');
    const u = await api('post', '/users').send({ email: 'entry@test.local', name: 'Entry', password: 'entry-password-1', roleId: role.id });
    expect(u.status).toBe(201);
    const t = (await http.post('/api/auth/login').send({ email: 'entry@test.local', password: 'entry-password-1' })).body.accessToken;
    const s = await api('get', `/shipments/${ids.awb}`, t);
    expect(s.status).toBe(200);
    expect(s.body.purchaseAmount).toBeUndefined();
    expect(s.body.forwardingNo).toBeUndefined();
    expect(s.body.service.vendor).toBeUndefined();
    expect((await api('post', '/invoices/preview', t).send({ customerId: ids.customer, from: '2026-01-01', to: '2026-12-31' })).status).toBe(403);
  });
});

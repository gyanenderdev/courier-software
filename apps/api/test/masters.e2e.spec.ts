/**
 * Simple masters (ITD Master menu): one engine for product, mode, country/state,
 * ticket type, portal popups and ~35 more.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('Simple masters (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('lists the master types with their fields', async () => {
    const r = await h.api('get', '/masters/types');
    expect(r.status).toBe(200);
    const types = r.body.map((t: any) => t.type);
    expect(types).toEqual(expect.arrayContaining(['product', 'mode', 'forwarder', 'country', 'state', 'city', 'ticket-type', 'popup', 'vehicle']));
    expect(r.body.length).toBeGreaterThanOrEqual(35);
    expect(await h.api('get', '/masters/nope').then((x) => x.status)).toBe(404);
  });

  it('creates, validates, edits and searches records', async () => {
    const p = await h.api('post', '/masters/product').send({ code: 'spx', name: 'Sample parcel', data: { format: 'ndox', commercial: 'yes' } });
    expect(p.status, JSON.stringify(p.body)).toBe(201);
    expect(p.body).toMatchObject({ code: 'SPX', active: true, data: { format: 'NDOX', commercial: true } });

    const noFormat = await h.api('post', '/masters/product').send({ code: 'DOC', name: 'Document' });
    expect(noFormat.status).toBe(400);
    expect(noFormat.body.message).toMatch(/Product format is required/);

    const dup = await h.api('post', '/masters/product').send({ code: 'SPX', name: 'Again', data: { format: 'DOX' } });
    expect(dup.status).toBe(400);
    expect(dup.body.message).toMatch(/already exists/);

    const bad = await h.api('post', '/masters/flight').send({ code: 'AI1', name: 'Air India', data: { number: 'AI-101', valuationChargePct: 'abc', foo: 1 } });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/must be a number/);
    expect(bad.body.message).toMatch(/Unknown field/);

    const ed = await h.api('patch', `/masters/product/${p.body.id}`).send({ active: false, data: { hideInPortal: true } });
    expect(ed.status).toBe(200);
    expect(ed.body).toMatchObject({ active: false, data: { format: 'NDOX', commercial: true, hideInPortal: true } });

    const list = await h.api('get', '/masters/product?q=sample');
    expect(list.body.total).toBe(1);
    expect((await h.api('get', '/masters/product/options')).body).toHaveLength(0); // inactive ones are not offered

    // Code is not used for some masters.
    const note = await h.api('post', '/masters/free-form-note').send({ code: 'X', name: 'Gift, no commercial value', data: { srNo: 1 } });
    expect(note.status).toBe(201);
    expect(note.body.code).toBeNull();
  });

  it('links records and blocks deleting one in use', async () => {
    const india = await h.api('post', '/masters/country').send({ code: 'IN', name: 'India', data: { dialCode: '+91', currencyCode: 'INR' } });
    expect(india.status).toBe(201);
    const missing = await h.api('post', '/masters/state').send({ code: 'DL', name: 'Delhi', data: { country: 'ZZ' } });
    expect(missing.status).toBe(400);
    expect(missing.body.message).toMatch(/Country "ZZ" not found/);

    // A ref may be given by code; it is stored as the id.
    const delhi = await h.api('post', '/masters/state').send({ code: 'DL', name: 'Delhi', data: { country: 'IN', gstStateCode: '07' } });
    expect(delhi.status, JSON.stringify(delhi.body)).toBe(201);
    expect(delhi.body.data.country).toBe(india.body.id);
    const states = await h.api('get', '/masters/state');
    expect(states.body.refs[india.body.id]).toBe('IN · India');

    const del = await h.api('delete', `/masters/country/${india.body.id}`);
    expect(del.status).toBe(400);
    expect(del.body.message).toMatch(/In use by State "Delhi"/);
    expect((await h.api('delete', `/masters/state/${delhi.body.id}`)).status).toBe(200);
    expect((await h.api('delete', `/masters/country/${india.body.id}`)).status).toBe(200);

    // Hubs come from the hub master.
    const hubs = await h.api('get', '/hubs');
    const route = await h.api('post', '/masters/route').send({ code: 'R1', name: 'Okhla route', data: { hub: hubs.body[0].code } });
    expect(route.status, JSON.stringify(route.body)).toBe(201);
    expect(route.body.data.hub).toBe(hubs.body[0].id);
  });

  it('exports and imports CSV (update by code, add new, report bad rows)', async () => {
    await h.api('post', '/masters/mode').send({ code: 'AIR', name: 'Air' });
    const csv = ['code,name,active', 'AIR,Air express,yes', 'SUR,Surface,yes', ',No code,yes'].join('\n');
    const imp = await h.api('post', '/masters/mode/import').send({ csv });
    expect(imp.status).toBe(201);
    expect(imp.body).toMatchObject({ rows: 3, created: 1, updated: 1 });
    expect(imp.body.errors[0]).toMatchObject({ row: 4 });
    expect(imp.body.errors[0].error).toMatch(/Code is required/);

    const exp = await h.api('get', '/masters/mode/export.csv');
    expect(exp.status).toBe(200);
    expect(exp.text).toContain(`"AIR","Air express","","yes"`);
    expect(exp.text).toContain(`"SUR","Surface","","yes"`);

    // Exported refs are codes, so the file imports back.
    await h.api('post', '/masters/expense-type').send({ code: 'FUEL', name: 'Fuel' });
    const sub = await h.api('post', '/masters/expense-sub-type/import').send({ csv: 'code,name,expenseType\nDSL,Diesel,FUEL' });
    expect(sub.body).toMatchObject({ created: 1, errors: [] });
    const subExp = await h.api('get', '/masters/expense-sub-type/export.csv');
    expect(subExp.text).toContain('"DSL","Diesel","FUEL","yes"');
  });

  it('checks permissions and shows live popups on the portal', async () => {
    const clerk = await h.userWithRole('Data Entry', 'masters.clerk@test.local');
    expect((await h.api('get', '/masters/mode', clerk.token)).status).toBe(200);
    expect((await h.api('post', '/masters/mode', clerk.token).send({ code: 'TR', name: 'Train' })).status).toBe(403);

    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    await h.api('post', '/masters/popup').send({ name: 'Diwali holiday', data: { description: 'Office closed on 1 Nov', from: '2020-01-01', till: today, target: 'ALL' } });
    await h.api('post', '/masters/popup').send({ name: 'Old news', data: { description: 'Gone', from: '2020-01-01', till: '2020-01-02', target: 'ALL' } });
    await h.api('post', '/masters/popup').send({ name: 'Hidden', data: { description: 'Not shown', from: '2020-01-01', till: '2099-01-01', target: 'NONE' } });

    const customers = await h.api('get', '/customers');
    await h.api('post', `/customers/${customers.body.items[0].id}/portal-users`).send({ name: 'Popup portal', email: 'popup@portal.test', password: 'portal-pass-123' });
    const portal = await h.login('popup@portal.test', 'portal-pass-123');
    const code = customers.body.items[0].code;
    await h.api('post', '/masters/popup').send({ name: 'Just you', data: { description: 'Rate change', from: '2020-01-01', till: today, target: 'SINGLE', customers: [code.toLowerCase()] } });
    await h.api('post', '/masters/popup').send({ name: 'Someone else', data: { description: 'x', from: '2020-01-01', till: today, target: 'MULTIPLE', customers: ['NOPE1', 'NOPE2'] } });
    const live = await h.api('get', '/portal/announcements', portal);
    expect(live.status).toBe(200);
    expect(live.body.map((p: any) => p.title).sort()).toEqual(['Diwali holiday', 'Just you']);
    expect((await h.api('get', '/masters/popup', portal)).status).toBe(403);
  });
  it('keeps full company, hub and invoice range details', async () => {
    const companies = await h.api('get', '/companies');
    const co = companies.body[0];
    const ed = await h.api('patch', `/companies/${co.id}`).send({ email: 'accounts@example.com', cin: 'U63000DL2020PTC000001', sacCode: '996812', website: 'example.com' });
    expect(ed.status, JSON.stringify(ed.body)).toBe(200);
    expect(ed.body).toMatchObject({ cin: 'U63000DL2020PTC000001', sacCode: '996812' });

    const sr = await h.api('post', `/companies/${co.id}/invoice-series`).send({ prefix: 'EXP/', suffix: '/26', name: 'Export', code: 'EXP', nextNo: 7, width: 3 });
    expect(sr.status, JSON.stringify(sr.body)).toBe(201);
    expect((await h.api('patch', `/companies/${co.id}/invoice-series/${sr.body.id}`).send({ nextNo: 3 })).status).toBe(400);
    // Already moved past 1, so the number format is fixed.
    expect((await h.api('patch', `/companies/${co.id}/invoice-series/${sr.body.id}`).send({ prefix: 'X/' })).status).toBe(400);
    const ok = await h.api('patch', `/companies/${co.id}/invoice-series/${sr.body.id}`).send({ nextNo: 20, invoiceHead: 'Export freight' });
    expect(ok.body).toMatchObject({ nextNo: 20, invoiceHead: 'Export freight' });

    const hub = await h.api('post', '/hubs').send({ code: 'pnq', name: 'Pune', type: 'DESTINATION', airportCode: 'PNQ', isDestination: true, cashAwbRange: '5000-5999', companyId: co.id });
    expect(hub.status, JSON.stringify(hub.body)).toBe(201);
    expect(hub.body).toMatchObject({ code: 'PNQ', type: 'DESTINATION', isDestination: true, cashAwbRange: '5000-5999' });
    expect((await h.api('post', '/hubs').send({ code: 'X1', name: 'Bad', cashAwbRange: '50-' })).status).toBe(400);
  });

  it('uses product, dispatch type and insurance masters on a booking', async () => {
    await h.api('post', '/masters/product').send({ code: 'DOC', name: 'Documents', data: { format: 'DOX' } });
    await h.api('post', '/masters/dispatch-type').send({ code: 'EXPR', name: 'Express' });
    await h.api('post', '/masters/insurance-by').send({ code: 'OWN', name: 'Owner risk' });
    const [customers, services] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services')]);
    const base = {
      customerId: customers.body.items[0].id, serviceId: services.body.find((s: any) => s.code === 'MOCK-EXP').id,
      shipper: { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' },
      consignee: { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' },
      boxes: [{ length: 10, breadth: 10, height: 2, weight: 0.5 }],
    };
    const s = await h.api('post', '/shipments').send({ ...base, docType: 'NDOX', productCode: 'doc', dispatchType: 'EXPR', insuranceBy: 'OWN' });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(s.body).toMatchObject({ productCode: 'DOC', docType: 'DOX', dispatchType: 'EXPR', insuranceBy: 'OWN' });
    const bad = await h.api('post', '/shipments').send({ ...base, productCode: 'NOPE' });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toMatch(/Product NOPE is not in the product master/);
  });
});

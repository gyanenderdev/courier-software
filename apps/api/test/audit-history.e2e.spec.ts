/**
 * Phase 46: every edit keeps old -> new values, one record's history, the
 * full audit log with filters, and who may see it.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;

run('audit history (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  const ids: Record<string, string> = {};
  const field = (rows: any[], name: string) => rows.flatMap((r) => r.changes).find((c: any) => c.field === name);

  beforeAll(async () => {
    h = await bootTestApp();
    ids.hub = (await h.api('get', '/hubs')).body[0].id;
    ids.vendor = (await h.api('get', '/vendors')).body[0].id;
    const companies = await h.api('get', '/companies');
    ids.company = companies.body[0].id;
    ids.customer = (await h.api('post', '/customers').send({ code: 'AUD01', name: 'Audit Cust', city: 'Delhi', billingCompanyId: ids.company })).body.id;
  });
  afterAll(async () => h?.app.close());

  it('hub, vendor, company and customer edits keep old and new values', async () => {
    const oldHub = (await h.api('get', '/hubs')).body[0];
    expect((await h.api('patch', `/hubs/${ids.hub}`).send({ phone: '011-1234' })).status).toBe(200);
    await h.api('patch', `/vendors/${ids.vendor}`).send({ name: 'Renamed vendor' });
    await h.api('patch', `/companies/${ids.company}`).send({ phone: '9999912345' });
    await h.api('patch', `/customers/${ids.customer}`).send({ city: 'Mumbai' });

    const hub = await h.api('get', `/audit/hub/${ids.hub}`);
    expect(hub.status).toBe(200);
    expect(field(hub.body.rows, 'phone')).toEqual({ field: 'phone', from: oldHub.phone ?? null, to: '011-1234' });
    expect(hub.body.rows[0].by).toBeTruthy();
    expect(field((await h.api('get', `/audit/vendor/${ids.vendor}`)).body.rows, 'name').to).toBe('Renamed vendor');
    expect(field((await h.api('get', `/audit/company/${ids.company}`)).body.rows, 'phone').to).toBe('9999912345');
    const cust = (await h.api('get', `/audit/customer/${ids.customer}`)).body.rows;
    expect(field(cust, 'city')).toEqual({ field: 'city', from: 'Delhi', to: 'Mumbai' });
    expect(cust.find((r: any) => r.action === 'create').created.code).toBe('AUD01');
  });

  it('settings and switches are diffed field by field', async () => {
    const svc = (await h.api('get', '/services')).body[0].id;
    await h.api('put', `/services/${svc}/settings`).send({ notes: 'first' });
    await h.api('put', `/services/${svc}/settings`).send({ notes: 'second' });
    const rows = (await h.api('get', `/audit/service/${svc}`)).body.rows;
    expect(field(rows, 'settings.notes')).toEqual({ field: 'settings.notes', from: 'first', to: 'second' });
  });

  it('zone delete keeps a copy of the record', async () => {
    const z = await h.api('post', '/zones').send({ code: 'AUDZ', name: 'Audit zone', countries: ['AU'] });
    await h.api('patch', `/zones/${z.body.id}`).send({ countries: ['AU', 'NZ'] });
    expect((await h.api('delete', `/zones/${z.body.id}`)).status).toBe(200);
    const rows = (await h.api('get', `/audit/zone/${z.body.id}`)).body.rows;
    expect(rows.map((r: any) => r.action)).toEqual(['delete', 'update', 'create']);
    expect(field(rows, 'countries')).toEqual({ field: 'countries', from: 'AU', to: 'AU,NZ' });
    expect(rows[0].deleted.code).toBe('AUDZ');
    expect(rows[0].record).toContain('AUDZ');
  });

  it('AWB edit records address and weight changes', async () => {
    const svc = (await h.api('get', '/services')).body.find((s: any) => s.code === 'MOCK-EXP').id;
    const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', country: 'IN' };
    const consignee = { name: 'Jo', phone: '+61400000000', line1: '1 St', city: 'Sydney', country: 'AU' };
    const s = await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: svc, shipper, consignee, actualWeight: 2 });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const u = await h.api('patch', `/shipments/${s.body.id}`).send({ consignee: { ...consignee, city: 'Melbourne' }, actualWeight: 3 });
    expect(u.status, JSON.stringify(u.body)).toBe(200);
    const rows = (await h.api('get', `/audit/shipment/${s.body.id}`)).body.rows;
    expect(field(rows, 'consignee.city')).toEqual({ field: 'consignee.city', from: 'Sydney', to: 'Melbourne' });
    expect(field(rows, 'actualWeight')).toMatchObject({ from: 2, to: 3 });
    expect(rows[0].record).toBe(s.body.awbNo);
    // the AWB number search finds it in the full log
    const log = await h.api('get', `/audit?q=${s.body.awbNo}`);
    expect(log.body.items.length).toBeGreaterThanOrEqual(2);
  });

  it('full log filters, options and CSV', async () => {
    const all = await h.api('get', '/audit?entity=hub');
    expect(all.status).toBe(200);
    expect(all.body.items.every((r: any) => r.entity === 'hub')).toBe(true);
    const opts = await h.api('get', '/audit/options');
    expect(opts.body.entities.map((e: any) => e.value)).toEqual(expect.arrayContaining(['hub', 'customer', 'zone']));
    const csv = await h.api('get', '/audit/export.csv?entity=customer');
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('Old value');
    expect(csv.text).toContain('Mumbai');
  });

  it('needs the history right; portal users never see it', async () => {
    const ops = (await h.userWithRole('Operation', 'ops-audit@test.local')).token;
    expect((await h.api('get', `/audit/hub/${ids.hub}`, ops)).status).toBe(403);
    expect((await h.api('get', '/audit', ops)).status).toBe(403);
    expect((await h.api('delete', '/audit/hub/' + ids.hub)).status).toBe(404);
  });
});

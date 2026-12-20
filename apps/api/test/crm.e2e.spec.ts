/**
 * Phase 4 CRM: complaint tickets with SLA and comments, sales inquiries with
 * follow-ups and conversion to a customer, staff tasks and the CRM summary.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const hours = (a: string, b: string) => (new Date(a).getTime() - new Date(b).getTime()) / 3_600_000;

run('crm (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  let cs: { id: string; token: string };
  let sales: { id: string; token: string };
  let ops: { id: string; token: string };

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services')]);
    ids.customer = customers.body.items[0].id;
    const s = await h.api('post', '/shipments').send({
      customerId: ids.customer, serviceId: services.body.find((x: any) => x.code === 'MOCK-EXP').id,
      shipper: { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', country: 'IN' },
      consignee: { name: 'John', phone: '+61400000000', line1: '1 George St', city: 'Sydney', country: 'AU' },
      actualWeight: 1,
    });
    ids.awb = s.body.awbNo;
    cs = await h.userWithRole('Customer Services', 'cs@test.local');
    sales = await h.userWithRole('Sales', 'sales@test.local');
    ops = await h.userWithRole('Operation', 'ops-crm@test.local');
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('opens a ticket on an AWB, fills the customer and sets the SLA from priority', async () => {
    const t = await h.api('post', '/tickets', ops.token).send({ awbNo: ids.awb.toLowerCase(), category: 'DELAY', priority: 'HIGH', subject: 'Shipment stuck at Sydney', contactPhone: '9811111111' });
    expect(t.status).toBe(201);
    expect(t.body.ticketNo).toMatch(/^TK\d{6}\d{3}$/);
    expect(t.body.customer.id).toBe(ids.customer);
    expect(t.body.shipment.awbNo).toBe(ids.awb);
    expect(hours(t.body.dueAt, t.body.createdAt)).toBeCloseTo(24, 1);
    expect(t.body.comments[0]).toMatchObject({ system: true, body: 'Ticket opened' });
    ids.ticket = t.body.id;

    expect((await h.api('post', '/tickets').send({ awbNo: 'NOPE123', category: 'DELAY', subject: 'xyz' })).status).toBe(400);
    // Operation can open and view but not change tickets.
    expect((await h.api('patch', `/tickets/${ids.ticket}`, ops.token).send({ status: 'CLOSED' })).status).toBe(403);
  });

  it('assigns, comments, and needs a resolution before resolving', async () => {
    const a = await h.api('patch', `/tickets/${ids.ticket}`, cs.token).send({ assignedToId: cs.id, priority: 'URGENT' });
    expect(a.status).toBe(200);
    expect(a.body.status).toBe('IN_PROGRESS'); // assigning an OPEN ticket starts it
    expect(hours(a.body.dueAt, a.body.createdAt)).toBeCloseTo(4, 1);
    expect(a.body.comments.at(-1).body).toContain('Assigned to');

    const c = await h.api('post', `/tickets/${ids.ticket}/comments`, cs.token).send({ body: 'Called the carrier, customs hold', internal: true });
    expect(c.body.comments.at(-1)).toMatchObject({ internal: true, system: false });

    expect((await h.api('patch', `/tickets/${ids.ticket}`, cs.token).send({ status: 'RESOLVED' })).status).toBe(400);
    const r = await h.api('patch', `/tickets/${ids.ticket}`, cs.token).send({ status: 'RESOLVED', resolution: 'Released by customs, delivered next day' });
    expect(r.body.status).toBe('RESOLVED');
    expect(r.body.resolvedAt).toBeTruthy();
    // A later PATCH that doesn't send the resolution keeps it.
    const p = await h.api('patch', `/tickets/${ids.ticket}`, cs.token).send({ subType: 'Customs hold' });
    expect(p.body.resolution).toBe('Released by customs, delivered next day');

    const mine = await h.api('get', '/tickets?mine=true&status=RESOLVED', cs.token);
    expect(mine.body.map((t: any) => t.id)).toContain(ids.ticket);
    const search = await h.api('get', `/tickets?q=${ids.awb}`);
    expect(search.body).toHaveLength(1);
  });

  it('runs an inquiry through follow-ups to a won customer', async () => {
    const i = await h.api('post', '/inquiries', sales.token).send({
      source: 'WEBSITE', companyName: 'Kapoor Textiles', contactName: 'Amit Kapoor', phone: '9822222222', city: 'Ludhiana', state: 'Punjab',
      destinations: ['au', 'nz'], monthlyShipments: 40, expectedRevenue: 120000, requirement: 'Garment samples, weekly',
    });
    expect(i.status).toBe(201);
    expect(i.body.inquiryNo).toMatch(/^IQ/);
    expect(i.body.assignedTo.id).toBe(sales.id); // defaults to whoever entered it
    expect(i.body.destinations).toEqual(['AU', 'NZ']);
    ids.inquiry = i.body.id;

    const tomorrow = new Date(Date.now() + 86_400_000).toISOString();
    const f = await h.api('post', '/follow-ups', sales.token).send({ inquiryId: ids.inquiry, dueAt: new Date().toISOString(), mode: 'CALL', purpose: 'First call' });
    expect(f.status).toBe(201);
    // Without crm:update you can only plan follow-ups for yourself.
    expect((await h.api('post', '/follow-ups', ops.token).send({ inquiryId: ids.inquiry, dueAt: tomorrow, purpose: 'x-call', assignedToId: sales.id })).status).toBe(403);

    const today = await h.api('get', '/follow-ups?when=today&mine=true', sales.token);
    expect(today.body.map((x: any) => x.id)).toContain(f.body.id);
    expect((await h.api('post', `/follow-ups/${f.body.id}/done`, ops.token).send({ outcome: 'n/a' })).status).toBe(403);
    const d = await h.api('post', `/follow-ups/${f.body.id}/done`, sales.token).send({ outcome: 'Interested, wants rates', next: { dueAt: tomorrow, mode: 'VISIT', purpose: 'Share rate card' } });
    expect(d.status).toBe(201);

    const inq = await h.api('get', `/inquiries/${ids.inquiry}`, sales.token);
    expect(inq.body.status).toBe('CONTACTED');
    expect(inq.body.followUps).toHaveLength(2);

    // Partial update must not wipe other fields.
    const u = await h.api('patch', `/inquiries/${ids.inquiry}`, sales.token).send({ status: 'QUOTED', quotedNote: 'AU 1400/0.5kg' });
    expect(u.body).toMatchObject({ status: 'QUOTED', city: 'Ludhiana', source: 'WEBSITE' });
    expect(u.body.destinations).toEqual(['AU', 'NZ']);
    expect((await h.api('patch', `/inquiries/${ids.inquiry}`, sales.token).send({ status: 'LOST' })).status).toBe(400);
    expect((await h.api('patch', `/inquiries/${ids.inquiry}`, sales.token).send({ status: 'WON' })).status).toBe(400);

    const conv = await h.api('post', `/inquiries/${ids.inquiry}/convert`, sales.token).send({ code: 'c0099', creditLimit: 50000 });
    expect(conv.status).toBe(201);
    expect(conv.body.customer).toMatchObject({ code: 'C0099', name: 'Kapoor Textiles', city: 'Ludhiana' });
    expect(conv.body.inquiry.status).toBe('WON');
    expect(conv.body.customer.billingCompanyId).toBeTruthy();
    // The open follow-up now also points at the customer.
    const fu = await h.api('get', `/follow-ups?customerId=${conv.body.customer.id}`, sales.token);
    expect(fu.body).toHaveLength(1);
    expect((await h.api('post', `/inquiries/${ids.inquiry}/convert`, sales.token).send({ code: 'C0100' })).status).toBe(400);
  });

  it('keeps staff tasks private unless you manage CRM', async () => {
    const t = await h.api('post', '/tasks', cs.token).send({ title: 'Call Kapoor about POD', dueAt: new Date(Date.now() - 3_600_000).toISOString(), assignedToId: ops.id });
    expect(t.status).toBe(201);
    const opsList = await h.api('get', '/tasks', ops.token);
    expect(opsList.body[0]).toMatchObject({ id: t.body.id, overdue: true });
    const other = await h.userWithRole('Operation', 'ops2-crm@test.local');
    expect((await h.api('get', '/tasks', other.token)).body).toHaveLength(0);
    expect((await h.api('patch', `/tasks/${t.body.id}`, other.token).send({ status: 'DONE' })).status).toBe(403);
    const done = await h.api('patch', `/tasks/${t.body.id}`, ops.token).send({ status: 'DONE' });
    expect(done.body.status).toBe('DONE');
    expect(done.body.doneAt).toBeTruthy();
  });

  it('summarises tickets, pipeline, follow-ups and tasks', async () => {
    await h.api('post', '/tickets').send({ category: 'BILLING', subject: 'Invoice query', customerId: ids.customer });
    const s = await h.api('get', '/crm/summary', sales.token);
    expect(s.status).toBe(200);
    expect(s.body.tickets.byStatus.RESOLVED).toBe(1);
    expect(s.body.tickets.open).toBe(1);
    expect(s.body.tickets.unassigned).toBe(1);
    expect(s.body.tickets.last30ByCategory).toMatchObject({ DELAY: 1, BILLING: 1 });
    expect(s.body.inquiries.won90).toBe(1);
    expect(s.body.inquiries.conversionRate90).toBe(100);
    expect(s.body.followUps).toEqual({ today: 0, overdue: 0 });
  });
});

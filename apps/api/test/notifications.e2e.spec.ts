/**
 * Phase 7 alerts: events from tracking, invoices, receipts and complaints are
 * turned into email / SMS / WhatsApp messages once each, honour customer
 * opt-outs, skip bad numbers, retry failures and keep texts valid.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NotificationsService } from '../src/notifications/notifications.module';
import { SendError } from '../src/notifications/providers';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); // IST date

run('alerts (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  let svc: NotificationsService;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Ravi', company: 'Ravi Exports', phone: '9810012345', line1: 'Okhla', city: 'New Delhi', country: 'IN' };
  const consignee = (phone: string) => ({ name: 'Emma Wilson', phone, email: 'emma@example.test', line1: '18 George St', city: 'Sydney', country: 'AU' });
  const book = async (phone = '+61 412 555 019') => {
    const r = await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee: consignee(phone), actualWeight: 2 });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body as { id: string; awbNo: string };
  };
  const event = (id: string, code: string) => h.api('post', `/tracking/shipments/${id}/events`).send({ code, description: code === 'DELIVERED' ? 'Delivered' : 'Out for delivery', location: 'Sydney' });
  const runNow = () => h.api('post', '/notifications/run');
  const outbox = async (qs = '') => (await h.api('get', `/notifications?pageSize=200${qs}`)).body.items as any[];
  const tpl = async (event: string, channel: string, recipient: string) =>
    ((await h.api('get', '/notifications/templates')).body.templates as any[]).find((t) => t.event === event && t.channel === channel && t.recipient === recipient);

  beforeAll(async () => {
    process.env.NOTIFY_EMAIL_DRIVER = 'log';
    process.env.NOTIFY_SMS_DRIVER = 'log';
    process.env.NOTIFY_WHATSAPP_DRIVER = 'log';
    process.env.PUBLIC_WEB_URL = 'https://track.example.test/';
    h = await bootTestApp();
    app = h.app;
    svc = app.get(NotificationsService);
    const [customers, services] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    await h.api('patch', `/customers/${ids.customer}`).send({ email: 'accounts@demo.test', phone: '9810099999' });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('starts with default templates, all channels in test mode, and no flood of old events', async () => {
    const st = await h.api('get', '/notifications/status');
    expect(st.body.channels.map((c: any) => [c.channel, c.driver, c.testMode])).toEqual([['EMAIL', 'log', true], ['SMS', 'log', true], ['WHATSAPP', 'log', true]]);
    const t = await h.api('get', '/notifications/templates');
    expect(t.body.templates.length).toBeGreaterThan(15);
    expect(t.body.events.DELIVERED.vars).toContain('awbNo');
    // The demo data already has tracking events: the first run only sets the starting point.
    expect((await runNow()).body.queued).toBe(0);
    expect(await outbox()).toHaveLength(0);
  });

  it('sends delivery alerts once, with the right text, to customer and consignee', async () => {
    const ofdSms = await tpl('OUT_FOR_DELIVERY', 'SMS', 'CONSIGNEE');
    expect((await h.api('patch', `/notifications/templates/${ofdSms.id}`).send({ active: true, providerTemplateId: 'DLT-123' })).status).toBe(200);
    const ofdWa = await tpl('OUT_FOR_DELIVERY', 'WHATSAPP', 'CONSIGNEE');
    await h.api('patch', `/notifications/templates/${ofdWa.id}`).send({ active: true });

    const s = await book();
    ids.awb = s.awbNo;
    ids.ship = s.id;
    expect((await event(s.id, 'OUT_FOR_DELIVERY')).status).toBe(201);
    expect((await event(s.id, 'DELIVERED')).status).toBe(201);
    const r = await runNow();
    expect(r.body.queued).toBe(3); // OFD SMS + WhatsApp to consignee, delivered email to customer
    expect(r.body.sent).toBe(3);

    const list = await outbox(`&shipmentId=${s.id}`);
    const sms = list.find((n) => n.channel === 'SMS');
    expect(sms.to).toBe('61412555019');
    expect(sms.body).toContain(`AWB ${s.awbNo} from Ravi Exports is out for delivery`);
    expect(sms.body).toContain(`https://track.example.test/track/${s.awbNo}`);
    expect(sms.status).toBe('SENT');
    expect(sms.error).toMatch(/Test mode/);
    expect(sms.awbNo).toBe(s.awbNo);
    const mail = list.find((n) => n.event === 'DELIVERED');
    expect([mail.channel, mail.recipient, mail.to]).toEqual(['EMAIL', 'CUSTOMER', 'accounts@demo.test']);
    expect(mail.subject).toBe(`Delivered: AWB ${s.awbNo} to Emma Wilson`);

    // A second "delivered" update for the same AWB does not alert again.
    await event(s.id, 'DELIVERED');
    expect((await runNow()).body.queued).toBe(0);
    // Search by AWB works.
    expect((await outbox(`&q=${s.awbNo}`)).length).toBe(3);
  });

  it('honours customer opt-outs and skips numbers without a country code', async () => {
    const put = await h.api('put', `/notifications/customers/${ids.customer}`).send({ off: ['whatsapp'], email: 'ops@demo.test, boss@demo.test' });
    expect(put.status).toBe(200);
    expect(put.body.off).toEqual(['WHATSAPP']);
    expect((await h.api('put', `/notifications/customers/${ids.customer}`).send({ phone: '12345' })).status).toBe(400);

    const s = await book('0412 555 019'); // Australian number without +61
    await event(s.id, 'OUT_FOR_DELIVERY');
    await event(s.id, 'DELIVERED');
    await runNow();
    const list = await outbox(`&shipmentId=${s.id}`);
    expect(list.find((n) => n.channel === 'WHATSAPP')).toBeUndefined();
    const sms = list.find((n) => n.channel === 'SMS');
    expect(sms.status).toBe('SKIPPED');
    expect(sms.error).toMatch(/country code/);
    expect(list.find((n) => n.event === 'DELIVERED').to).toBe('ops@demo.test, boss@demo.test');
    expect((await h.api('post', `/notifications/${sms.id}/retry`)).status).toBe(400); // still a bad number
    await h.api('put', `/notifications/customers/${ids.customer}`).send({ off: [] });
  });

  it('alerts on invoice, payment and complaint updates, not on internal notes or the customer\'s own reply', async () => {
    const companies = await h.api('get', '/companies');
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, seriesId: companies.body[0].series[0].id, from: today(), to: today() });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    const rc = await h.api('post', '/receipts').send({ customerId: ids.customer, receiptDate: today(), amount: 500, mode: 'NEFT', reference: 'UTR123' });
    expect(rc.status, JSON.stringify(rc.body)).toBe(201);

    const t = await h.api('post', '/tickets').send({ awbNo: ids.awb, category: 'DAMAGE', subject: 'Box torn', contactEmail: 'claims@demo.test' });
    expect(t.status, JSON.stringify(t.body)).toBe(201);
    await h.api('post', `/tickets/${t.body.id}/comments`).send({ body: 'Check CCTV first', internal: true });
    await h.api('post', `/tickets/${t.body.id}/comments`).send({ body: 'We have asked the delivery partner for photos.', internal: false });
    const portal = await h.api('post', `/customers/${ids.customer}/portal-users`).send({ name: 'Portal', email: 'portal@alerts.test', password: 'portal-pass-123' });
    const pt = await h.login(portal.body.email, 'portal-pass-123');
    expect((await h.api('post', `/portal/tickets/${t.body.id}/comments`, pt).send({ body: 'Thanks' })).status).toBe(201);
    expect((await h.api('patch', `/tickets/${t.body.id}`).send({ status: 'RESOLVED', resolution: 'Refund of Rs 500 given' })).status).toBe(200);

    await runNow();
    const all = await outbox();
    const by = (e: string) => all.filter((n) => n.event === e);
    expect(by('INVOICE_RAISED')).toHaveLength(1);
    expect(by('INVOICE_RAISED')[0].subject).toBe(`Invoice ${inv.body.invoiceNo} for Rs ${Number(inv.body.total).toFixed(2)}`);
    expect(by('PAYMENT_RECEIVED')[0].body).toContain('Rs 500.00');
    expect(by('TICKET_OPENED')[0].to).toBe('claims@demo.test');
    expect(by('TICKET_REPLY')).toHaveLength(1);
    expect(by('TICKET_REPLY')[0].body).toContain('asked the delivery partner');
    expect(by('TICKET_RESOLVED')[0].body).toContain('Refund of Rs 500 given');
  });

  it('retries failures with a wait, gives up on permanent errors, and staff can send again', async () => {
    const real = svc.providers.EMAIL!;
    let fail: SendError | null = new SendError('SMTP timeout');
    svc.providers.EMAIL = { name: 'flaky', testMode: false, send: async () => { if (fail) throw fail; return { ref: 'ok-1' }; } };
    const s = await book();
    await event(s.id, 'DELIVERED');
    await runNow();
    let mail = (await outbox(`&shipmentId=${s.id}`))[0];
    expect([mail.status, mail.attempts, mail.error]).toEqual(['QUEUED', 1, 'SMTP timeout']);
    expect(new Date(mail.nextAttemptAt).getTime()).toBeGreaterThan(Date.now() + 30_000);

    fail = new SendError('Mailbox does not exist', true);
    await (app.get((await import('../src/prisma/prisma.service')).PrismaService) as any).notification.update({ where: { id: mail.id }, data: { nextAttemptAt: new Date() } });
    await runNow();
    mail = (await outbox(`&shipmentId=${s.id}`))[0];
    expect([mail.status, mail.attempts]).toEqual(['FAILED', 2]);

    fail = null;
    expect((await h.api('post', `/notifications/${mail.id}/retry`)).status).toBe(201);
    await runNow();
    mail = (await outbox(`&shipmentId=${s.id}`))[0];
    expect([mail.status, mail.providerRef, mail.error]).toEqual(['SENT', 'ok-1', null]);
    svc.providers.EMAIL = real;
  });

  it('checks template edits, sends test messages and limits who can change alerts', async () => {
    const t = await tpl('DELIVERED', 'EMAIL', 'CUSTOMER');
    const bad = await h.api('patch', `/notifications/templates/${t.id}`).send({ body: 'AWB {{awbNo}} {{invoiceNo}}' });
    expect(bad.status).toBe(400);
    expect(bad.body.message).toContain('{{invoiceNo}}');
    const test = await h.api('post', `/notifications/templates/${t.id}/test`).send({ to: 'me@demo.test' });
    expect(test.status).toBe(201);
    expect(test.body.testMode).toBe(true);
    expect((await h.api('post', `/notifications/templates/${t.id}/test`).send({ to: 'not-an-email' })).status).toBe(400);
    const sms = await tpl('OUT_FOR_DELIVERY', 'SMS', 'CONSIGNEE');
    expect((await h.api('post', `/notifications/templates/${sms.id}/test`).send({ to: '9810012345' })).body.ok).toBe(true);

    const cs = await h.userWithRole('Customer Services', 'cs.alerts@test.local');
    expect((await h.api('get', '/notifications', cs.token)).status).toBe(200);
    expect((await h.api('patch', `/notifications/templates/${t.id}`, cs.token).send({ active: false })).status).toBe(403);
    expect((await h.api('post', '/notifications/run', cs.token)).status).toBe(403);
    const entry = await h.userWithRole('Data Entry', 'entry.alerts@test.local');
    expect((await h.api('get', '/notifications', entry.token)).status).toBe(403);
  });
});

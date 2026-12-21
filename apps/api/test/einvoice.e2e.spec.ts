/**
 * GST e-invoicing (sandbox IRP): company switch, B2C skip, IRN on invoice and
 * notes, QR on the print, 24-hour cancel, cancel order with the invoice,
 * 30-day rule, failed checks kept on the register.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PrismaService } from '../src/prisma/prisma.service';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10); // IST date

run('GST e-invoicing (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  let prisma: PrismaService;
  const ids: Record<string, string> = {};
  let clerk: string;
  const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
  const book = () => h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 1 });
  const invoice = async (invoiceDate?: string) => {
    expect((await book()).status).toBe(201);
    const r = await h.api('post', '/invoices').send({ customerId: ids.customer, seriesId: ids.series, from: invoiceDate ?? today(), to: today(), invoiceDate });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    return r.body;
  };
  const settings = (b: Record<string, unknown>) => h.api('put', `/einvoice/settings/${ids.company}`).send({ pincode: '110037', city: 'New Delhi', ...b });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    prisma = app.get(PrismaService);
    const [customers, services, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.company = companies.body[0].id;
    ids.series = companies.body[0].series[0].id;
    clerk = (await h.userWithRole('Data Entry', 'einv.clerk@test.local')).token;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('reads the company e-invoice settings (GET is not caught by /:kind/:id)', async () => {
    const r = await h.api('get', `/einvoice/settings/${ids.company}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.companyId).toBe(ids.company);
  });

  it('is off until switched on; B2C customers need no IRN', async () => {
    const inv = await invoice();
    expect((await h.api('get', `/einvoice/invoice/${inv.id}`)).body).toMatchObject({ state: 'NOT_APPLICABLE', reason: expect.stringMatching(/not switched on/) });
    const s = await settings({ enabled: true, autoGenerate: false });
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body).toMatchObject({ enabled: true, mode: 'SANDBOX', pincode: '110037' });
    expect((await settings({ enabled: true, pincode: '0123' })).status).toBe(400);
    const st = await h.api('get', `/einvoice/invoice/${inv.id}`);
    expect(st.body).toMatchObject({ state: 'NOT_APPLICABLE', reason: expect.stringMatching(/B2C/) });
    expect((await h.api('post', `/einvoice/invoice/${inv.id}/generate`)).status).toBe(400);
  });

  it('generates the IRN, prints the QR and blocks cancelling the invoice while the IRN is live', async () => {
    await h.api('patch', `/customers/${ids.customer}`).send({ gstin: '27ABCDE1234F1Z0', state: 'Maharashtra', address: 'Andheri East', city: 'Mumbai', pincode: '400069' });
    const inv = await invoice();
    expect(Number(inv.igst)).toBeGreaterThan(0);
    const before = await h.api('get', `/einvoice/invoice/${inv.id}`);
    expect(before.body).toMatchObject({ state: 'PENDING', problems: [] });
    expect((await h.api('post', `/einvoice/invoice/${inv.id}/generate`, clerk)).status).toBe(403);

    const g = await h.api('post', `/einvoice/invoice/${inv.id}/generate`);
    expect(g.status, JSON.stringify(g.body)).toBe(201);
    expect(g.body).toMatchObject({ state: 'GENERATED', cancellable: true, mode: 'SANDBOX' });
    expect(g.body.einvoice.irn).toMatch(/^[0-9a-f]{64}$/);
    expect(g.body.einvoice.ackNo).toMatch(/^\d{15}$/);
    expect(g.body.einvoice.signedInvoice).toBeUndefined();
    expect((await h.api('post', `/einvoice/invoice/${inv.id}/generate`)).body.message).toMatch(/already generated/);

    const row = await prisma.eInvoice.findUnique({ where: { invoiceId: inv.id } });
    expect(row!.payload).toMatchObject({ TranDtls: { SupTyp: 'B2B' }, DocDtls: { Typ: 'INV', No: inv.invoiceNo }, BuyerDtls: { Gstin: '27ABCDE1234F1Z0', Pos: '27' }, SellerDtls: { Stcd: '07', Pin: 110037 } });

    const print = await h.api('get', `/invoices/${inv.id}/print`);
    expect(print.text).toContain(g.body.einvoice.irn);
    expect(print.text).toContain('<svg');
    expect(print.text).toMatch(/SANDBOX IRN/);
    expect((await h.api('get', `/invoices/${inv.id}`)).body.einvoice).toMatchObject({ status: 'GENERATED' });

    const blocked = await h.api('post', `/invoices/${inv.id}/cancel`).send({ reason: 'wrong customer' });
    expect(blocked.body.message).toMatch(/Cancel the IRN first/);

    expect((await h.api('post', `/einvoice/invoice/${inv.id}/cancel`).send({ reason: '9', remark: 'x' })).status).toBe(400);
    const c = await h.api('post', `/einvoice/invoice/${inv.id}/cancel`).send({ reason: '2', remark: 'Wrong customer billed' });
    expect(c.status, JSON.stringify(c.body)).toBe(201);
    expect(c.body).toMatchObject({ state: 'CANCELLED', einvoice: { cancelReason: 'Data entry mistake', cancelRemark: 'Wrong customer billed' } });
    expect((await h.api('post', `/invoices/${inv.id}/cancel`).send({ reason: 'wrong customer' })).status).toBe(201);
    const hist = await prisma.auditLog.findMany({ where: { entityId: inv.id } });
    expect(hist.map((x) => x.action)).toEqual(expect.arrayContaining(['irn_generate', 'irn_cancel', 'cancel']));
  });

  it('cancels only within 24 hours', async () => {
    const inv = await invoice();
    await h.api('post', `/einvoice/invoice/${inv.id}/generate`);
    await prisma.eInvoice.update({ where: { invoiceId: inv.id }, data: { ackDate: new Date(Date.now() - 25 * 3600_000) } });
    expect((await h.api('get', `/einvoice/invoice/${inv.id}`)).body.cancellable).toBe(false);
    const r = await h.api('post', `/einvoice/invoice/${inv.id}/cancel`).send({ reason: '4', remark: 'Late fix' });
    expect(r.body.message).toMatch(/within 24 hours/);
    ids.oldInvoice = inv.id;
  });

  it('auto-generates for new invoices and credit notes', async () => {
    await settings({ enabled: true, autoGenerate: true });
    const inv = await invoice();
    expect(inv.einvoice).toMatchObject({ status: 'GENERATED' });
    const cn = await h.api('post', '/notes').send({ kind: 'CREDIT', customerId: ids.customer, invoiceId: inv.id, noteDate: today(), taxableAmount: 10, reason: 'Weight correction' });
    expect(cn.status, JSON.stringify(cn.body)).toBe(201);
    expect(cn.body.einvoice).toMatchObject({ status: 'GENERATED' });
    const row = await prisma.eInvoice.findUnique({ where: { noteId: cn.body.id } });
    expect(row!.payload).toMatchObject({ DocDtls: { Typ: 'CRN' }, RefDtls: { PrecDocDtls: [{ InvNo: inv.invoiceNo }] } });
    expect((await h.api('post', `/notes/${cn.body.id}/cancel`).send({ reason: 'oops' })).body.message).toMatch(/IRN/);
  });

  it('keeps failed checks on the register and refuses documents past 30 days when the rule is on', async () => {
    await h.api('patch', `/customers/${ids.customer}`).send({ pincode: '' });
    await settings({ enabled: true, autoGenerate: true });
    const inv = await invoice();
    expect(inv.einvoice).toMatchObject({ status: 'FAILED', error: expect.stringMatching(/Customer pincode/) });
    const reg = await h.api('get', '/einvoice?state=FAILED');
    expect(reg.body.rows.map((r: any) => r.docNo)).toContain(inv.invoiceNo);
    expect(reg.body.summary.GENERATED).toBeGreaterThanOrEqual(3);

    await h.api('patch', `/customers/${ids.customer}`).send({ pincode: '400069' });
    const bulk = await h.api('post', '/einvoice/bulk-generate').send({ docs: [{ kind: 'invoice', id: inv.id }, { kind: 'invoice', id: ids.oldInvoice }] });
    expect(bulk.body).toMatchObject({ ok: 1, failed: 1 });

    await settings({ enabled: true, autoGenerate: false, thirtyDayRule: true });
    const old = new Date(Date.now() - 40 * 86_400_000).toISOString().slice(0, 10);
    const late = await invoice(old);
    expect((await h.api('post', `/einvoice/invoice/${late.id}/generate`)).body.message).toMatch(/older than 30 days/);
  });
});

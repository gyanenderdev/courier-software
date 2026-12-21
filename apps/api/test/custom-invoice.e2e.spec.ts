/**
 * ITD Custom Invoice: print layouts with picked columns, charge columns and display options;
 * the customer's layout (or the system default) is used when an invoice is printed.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TestHarness } from './harness';

const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

describe('ITD custom invoice layouts (e2e)', () => {
  let h: TestHarness;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const layout = (extra: Record<string, unknown> = {}) => ({
    code: 'ci1', name: 'Courier Tax Invoice', prefix: 'CC/', suffix: '/26', companyNameColor: '#1e4fa8', paymentInfo: 'Pay within 15 days',
    columns: [{ key: 'sr_no', width: 30 }, { key: 'awb_no', width: 100 }, { key: 'consignee_name', width: 120 }, { key: 'ch_weight', width: 60 }, { key: 'rate_per_kg', width: 60 }, { key: 'freight', width: 80 }],
    charges: [{ code: 'fsc', width: 60 }],
    company: ['dis_company_name', 'dis_company_gst', 'not_real'], options: ['dis_gst_per', 'dis_taxa_amt', 'dis_igst_total', 'dis_cgst_total', 'dis_sgst_total', 'rename_awb_as_mawb', 'dis_invoice_suffix', 'show_customer_code'], customer: ['dis_customer_gst'],
    ...extra,
  });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.series = companies.body[0].series[0].id;
    const shipper = { name: 'Ravi', phone: '9999999999', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
    const consignee = { name: 'Jane Consignee', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };
    const s = await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 2 });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, from: today(), to: today(), seriesId: ids.series, shipmentIds: [s.body.id] });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    ids.invoice = inv.body.id;
    ids.invoiceNo = inv.body.invoiceNo;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('serves the ITD column and option lists', async () => {
    const r = await h.api('get', '/custom-invoices/catalog');
    expect(r.status).toBe(200);
    expect(r.body.columns.length).toBeGreaterThan(60);
    expect(r.body.options.find((o: any) => o.key === 'display_round_off')).toBeTruthy();
    expect(r.body.company.length).toBe(25);
  });

  it('saves a layout (unknown flags dropped, codes upper-cased) and refuses bad input', async () => {
    const r = await h.api('post', '/custom-invoices').send(layout());
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ code: 'CI1', charges: [{ code: 'FSC', width: 60 }], company: ['dis_company_name', 'dis_company_gst'] });
    ids.layout = r.body.id;
    expect((await h.api('post', '/custom-invoices').send(layout())).status).toBe(400); // duplicate code
    expect((await h.api('post', '/custom-invoices').send(layout({ code: 'X2', columns: [{ key: 'nope', width: 10 }] }))).status).toBe(400);
    expect((await h.api('post', '/custom-invoices').send(layout({ code: 'X3', columns: [{ key: 'awb_no' }, { key: 'awb_no' }] }))).status).toBe(400);
    expect((await h.api('post', '/custom-invoices').send(layout({ code: 'X4', companyNameColor: 'blue' }))).status).toBe(400);
  });

  it('prints with the asked layout, the customer layout, or the system default', async () => {
    const built = await h.api('get', `/invoices/${ids.invoice}/print`);
    expect(built.status).toBe(200);
    expect(built.text).not.toContain('MAWB No.');
    const asked = await h.api('get', `/invoices/${ids.invoice}/print?layout=ci1`);
    expect(asked.text).toContain('MAWB No.');
    expect(asked.text).toContain(`CC/${ids.invoiceNo}/26`);
    expect(asked.text).toContain('Jane Consignee');
    expect(asked.text).toContain('Pay within 15 days');
    expect(asked.text).toContain('color:#1e4fa8');
    // customer option picks it
    await h.api('put', `/customers/${ids.customer}/form/options`).send({ customInvoice: 'CI1' });
    expect((await h.api('get', `/invoices/${ids.invoice}/print`)).text).toContain('MAWB No.');
    await h.api('put', `/customers/${ids.customer}/form/options`).send({});
    // system default
    const def = await h.api('post', '/custom-invoices').send(layout({ code: 'DEF', isSystemDefault: true, options: ['replace_invoice_with_ledger'] }));
    expect(def.status, JSON.stringify(def.body)).toBe(201);
    expect((await h.api('get', `/invoices/${ids.invoice}/print`)).text).toContain('Ledger no:');
    // only one default
    await h.api('put', `/custom-invoices/${ids.layout}`).send(layout({ isSystemDefault: true }));
    expect((await h.api('get', '/custom-invoices/DEF')).body.isSystemDefault).toBe(false);
    expect((await h.api('get', `/invoices/${ids.invoice}/print?layout=BUILTIN`)).text).not.toContain('MAWB No.');
    expect((await h.api('get', `/invoices/${ids.invoice}/print?layout=MISSING`)).status).toBe(400);
  });
});

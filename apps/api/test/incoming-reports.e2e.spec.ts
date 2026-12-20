/** Hub incoming transfers (PCS remaining, receive by any number), vendor bill search, the last ITD reports. */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TEST_DB } from './harness';

const run = TEST_DB ? describe : describe.skip;
const today = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);

run('Incoming transfers, vendor bill search, extra reports (e2e)', () => {
  let h: Awaited<ReturnType<typeof bootTestApp>>;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const ships: any[] = [];
  const shipper = { name: 'Ravi', phone: '9811122233', line1: 'Okhla', city: 'New Delhi', state: 'Delhi', pincode: '110020', country: 'IN' };
  const consignee = { name: 'John Smith', phone: '+61400000000', line1: '1 George St', city: 'Sydney', pincode: '2000', country: 'AU' };

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, hubs, companies] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/hubs'), h.api('get', '/companies')]);
    ids.customer = customers.body.items[0].id;
    const svc = services.body.find((s: any) => s.code === 'MOCK-EXP');
    ids.service = svc.id;
    ids.vendor = svc.vendorId;
    ids.del = hubs.body.find((x: any) => x.code === 'DEL').id;
    ids.bom = hubs.body.find((x: any) => x.code === 'BOM').id;
    ids.company = companies.body[0].id;
    for (const [i, pcs] of [[1, 2], [2, 3]]) {
      const r = await h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, shipper, consignee, actualWeight: 3, pieces: pcs, contents: 'Shirts', referenceNo: `REF-IN-${i}` });
      expect(r.status, JSON.stringify(r.body)).toBe(201);
      ships.push(r.body);
    }
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('incoming transfer shows PCS remaining and receives by reference no. on any transfer', async () => {
    const t = await h.api('post', '/transfers').send({ fromHubId: ids.del, toHubId: ids.bom, vehicleNo: 'DL01ZZ0001' });
    for (const s of ships) expect((await h.api('post', `/transfers/${t.body.id}/scan`).send({ awbNo: s.awbNo })).status).toBe(201);
    await h.api('post', `/transfers/${t.body.id}/dispatch`).send({});
    const pcs = ships.reduce((n, s) => n + s.pieces, 0);

    let row = (await h.api('get', '/transfers?incoming=true')).body.find((x: any) => x.id === t.body.id);
    expect(row).toMatchObject({ awbCount: 2, pieces: pcs, awbRemaining: 2, pcsRemaining: pcs });
    const all = await h.api('get', '/transfers/incoming-awbs');
    expect(all.body.map((a: any) => a.awbNo)).toEqual(expect.arrayContaining(ships.map((s) => s.awbNo)));

    const r = await h.api('post', '/transfers/receive').send({ awbNo: 'REF-IN-1' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body).toMatchObject({ awbNo: ships[0].awbNo, transferNo: t.body.transferNo, remaining: 1 });
    row = (await h.api('get', `/transfers?awbNo=${ships[1].awbNo}`)).body.find((x: any) => x.id === t.body.id);
    expect(row).toMatchObject({ awbRemaining: 1, pcsRemaining: ships[1].pieces });
    expect((await h.api('post', '/transfers/receive').send({ awbNo: 'REF-IN-1' })).status).toBe(404); // already in
    expect((await h.api('get', '/transfers?q=dl01zz')).body.map((x: any) => x.id)).toEqual([t.body.id]);
  });

  it('vendor bills can be found by AWB or reference no. and show missing AWBs', async () => {
    const csv = `awb,weight,amount\n${ships[0].awbNo},3,900\nNOT-OURS-1,1,300\n`;
    const bill = await h.api('post', '/purchase-bills').send({ vendorId: ids.vendor, companyId: ids.company, billNo: 'VB-SEARCH-1', billDate: today(), taxableAmount: 1200, linesCsv: csv });
    expect(bill.status, JSON.stringify(bill.body)).toBe(201);
    for (const ref of [ships[0].awbNo, 'REF-IN-1', 'not-ours-1']) {
      const l = await h.api('get', `/purchase-bills?ref=${ref}`);
      expect(l.body.map((b: any) => b.billNo), ref).toEqual(['VB-SEARCH-1']);
    }
    const one = (await h.api('get', '/purchase-bills?q=vb-search')).body[0];
    expect(one.missingAwbs).toBe(1);
    expect((await h.api('get', '/purchase-bills?ref=NOTHING')).body).toEqual([]);
  });

  it('not in-scanned, undelivered, daily, sales and AWB-wise outstanding reports', async () => {
    const q = `from=${today()}&to=${today()}`;
    const col = (out: any, label: string) => out.columns.findIndex((c: any) => c.label === label);

    const ni = (await h.api('get', `/fixed-reports/not-inscan?${q}`)).body;
    // ships[0] was received at BOM, which in-scans it
    expect(ni.rows.map((r: any[]) => r[0])).toContain(ships[1].awbNo);
    expect(ni.rows.map((r: any[]) => r[0])).not.toContain(ships[0].awbNo);

    const und = (await h.api('get', `/fixed-reports/undelivered?${q}`)).body;
    expect(und.rows.map((r: any[]) => r[0])).toEqual(expect.arrayContaining(ships.map((s) => s.awbNo)));

    const daily = (await h.api('get', `/fixed-reports/daily-receipt-sales?${q}`)).body;
    expect(daily.rows).toHaveLength(1);
    expect(daily.rows[0][col(daily, 'AWBs')]).toBeGreaterThanOrEqual(2);

    const series = (await h.api('get', '/companies')).body[0].series[0].id;
    const inv = await h.api('post', '/invoices').send({ customerId: ids.customer, from: today(), to: today(), seriesId: series });
    expect(inv.status, JSON.stringify(inv.body)).toBe(201);
    const sales = (await h.api('get', `/fixed-reports/sales-report?${q}`)).body;
    const srow = sales.rows.find((r: any[]) => r[0] === inv.body.invoiceNo);
    expect(srow[col(sales, 'Grand total')]).toBe(Number(inv.body.total));

    const out = (await h.api('get', `/fixed-reports/awb-outstanding?to=${today()}&awb=${ships[0].awbNo},${ships[1].awbNo}`)).body;
    expect(out.rows).toHaveLength(2);
    const sum = out.rows.reduce((t: number, r: any[]) => t + r[col(out, 'AWB share of outstanding')], 0);
    const mine = inv.body.shipments.filter((s: any) => ships.some((x) => x.awbNo === s.awbNo)).reduce((t: number, s: any) => t + Number(s.taxableAmount), 0);
    expect(sum).toBeCloseTo((Number(inv.body.total) * mine) / Number(inv.body.taxableAmount), 0);
  });
});

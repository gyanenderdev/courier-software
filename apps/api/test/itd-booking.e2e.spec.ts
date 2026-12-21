/**
 * ITD New Booking (docket/add) extra sections: catalog fields, address extras,
 * pickup / billing addresses, CSB V block, carrier API blocks, invoice header and the
 * "Pick up request: yes" pickup.
 */
import { INestApplication } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { bootTestApp, TestHarness } from './harness';

describe('ITD booking form extras (e2e)', () => {
  let h: TestHarness;
  let app: INestApplication;
  const ids: Record<string, string> = {};
  const shipper = { name: 'Asha', phone: '9876543210', line1: '12 MG Road', city: 'New Delhi', state: 'Delhi', pincode: '110001', country: 'IN' };
  const consignee = { name: 'Bob', phone: '0298765432', line1: '1 George St', city: 'Sydney', state: 'NSW', pincode: '2000', country: 'AU' };
  const book = (extra: Record<string, unknown> = {}) =>
    h.api('post', '/shipments').send({ customerId: ids.customer, serviceId: ids.service, hubId: ids.hub, shipper, consignee, contents: 'Shirts', actualWeight: 1, ...extra });

  beforeAll(async () => {
    h = await bootTestApp();
    app = h.app;
    const [customers, services, hubs, vendors] = await Promise.all([h.api('get', '/customers'), h.api('get', '/services'), h.api('get', '/hubs'), h.api('get', '/vendors')]);
    ids.customer = customers.body.items[0].id;
    ids.service = services.body.find((s: any) => s.code === 'MOCK-EXP').id;
    ids.hub = hubs.body[0].id;
    ids.vendor = vendors.body[0].id;
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it('serves the booking field catalog with general groups and carrier blocks', async () => {
    const r = await h.api('get', '/shipments/booking-fields');
    expect(r.status).toBe(200);
    expect(r.body.fields.length).toBeGreaterThan(80);
    expect(r.body.fields.find((f: any) => f.key === 'beSbNo')).toMatchObject({ group: 'Customs', type: 'text' });
    expect(Object.keys(r.body.carriers)).toEqual(expect.arrayContaining(['dhl', 'fedex', 'ups', 'delhivery', 'bluedart', 'aramex', 'xpression']));
    expect(r.body.carriers.fedex.fields.find((f: any) => f.key === 'shippingChargePayor').options).toContain('RECIPIENT');
  });

  it('saves catalog fields, address extras, pickup / billing address, carrier blocks and invoice header', async () => {
    const s = await book({
      shipper: { ...shipper, line3: 'Near Metro', whatsapp: '9876500000', partyType: 'BUSINESS', gstinType: 'GSTIN', iec: 'ABCDE12345' },
      consignee: { ...consignee, houseNumber: '7B', eori: 'GB123', phone2: '0400000000' },
      items: [{ description: 'Shirt', hsCode: '61091000', quantity: 2, unitValue: 10, boxNo: 1, commodityCode: 'C1', gstRate: 5 }],
      bookingExtra: {
        beSbNo: 'SB-9', beSbDate: '2026-12-20', flightNo: 'AI-101', vehicleType: 'TRUCK', billTo: 'SHIPPER', assessableValue: '1500', invoiceRemark1: 'Urgent', destHubId: ids.hub, coVendorId: ids.vendor, emptyOne: undefined,
        pickupAddress: { name: 'Warehouse', line1: 'Plot 4', city: 'Gurgaon', pincode: '122001', country: 'in' },
        billingAddress: { company: 'Asha Exports', line1: '1 Billing St', city: 'Delhi', billingChargeableWeight: 2 },
        carrier: { fedex: { shippingChargePayor: 'SENDER', totalInsuredValue: '100', usingGst: 'on' }, dhl: { apiType: 'EXPRESS', moreThan50k: false } },
        invoice: { create: true, invoiceType: 'COMMERCIAL', currency: 'USD', discount: 5 },
      },
    });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    const x = s.body.bookingExtra;
    expect(x).toMatchObject({ beSbNo: 'SB-9', vehicleType: 'TRUCK', billTo: 'SHIPPER', assessableValue: 1500, invoiceRemark1: 'Urgent', destHubId: ids.hub });
    expect(x.pickupAddress).toMatchObject({ name: 'Warehouse', country: 'IN' });
    expect(x.billingAddress).toMatchObject({ company: 'Asha Exports', billingChargeableWeight: 2 });
    expect(x.carrier.fedex).toMatchObject({ shippingChargePayor: 'SENDER', totalInsuredValue: 100, usingGst: true });
    expect(x.invoice).toMatchObject({ create: true, currency: 'USD', discount: 5 });
    expect(s.body.shipper).toMatchObject({ line3: 'Near Metro', partyType: 'BUSINESS', iec: 'ABCDE12345' });
    expect(s.body.consignee).toMatchObject({ houseNumber: '7B', eori: 'GB123' });
    expect(s.body.items[0]).toBeTruthy();
  });

  it('rejects bad catalog values, unknown carrier blocks and unknown hubs', async () => {
    const bad = await book({ bookingExtra: { vehicleType: 'ROCKET' } });
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).toContain('Vehicle type');
    const date = await book({ bookingExtra: { igmDate: '20/12/2026' } });
    expect(date.status).toBe(400);
    const carrier = await book({ bookingExtra: { carrier: { pigeon: { x: 1 } } } });
    expect(carrier.status).toBe(400);
    expect(JSON.stringify(carrier.body)).toContain('Unknown carrier block pigeon');
    const field = await book({ bookingExtra: { carrier: { fedex: { notAField: 'x' } } } });
    expect(field.status).toBe(400);
    const hub = await book({ bookingExtra: { destHubId: 'nope' } });
    expect(hub.status).toBe(400);
    expect(hub.body.message).toContain('Destination hub not found');
  });

  it('"Pick up request: yes" raises a pickup for the AWB from the pickup modal', async () => {
    const s = await book({ bookingExtra: { pickupRequest: true, pickupDate: '2026-12-22', pickupTime: '15:30', tokenNo: 'TK-5', pickup: { slot: '2-6 PM', remarks: 'Call first', name: 'Ravi', line1: 'Gate 2, Okhla', city: 'New Delhi', pincode: '110020', phone: '9000000000' } } });
    expect(s.status, JSON.stringify(s.body)).toBe(201);
    expect(s.body.pickupRequestId).toBeTruthy();
    const p = await h.api('get', `/pickups/${s.body.pickupRequestId}`);
    expect(p.status).toBe(200);
    expect(p.body).toMatchObject({ contactName: 'Ravi', timeSlot: '2-6 PM', tokenNo: 'TK-5', remarks: 'Call first' });
    expect(p.body.address).toMatchObject({ line1: 'Gate 2, Okhla', pincode: '110020' });
    expect(new Date(p.body.pickupDate).toISOString()).toBe('2026-12-22T10:00:00.000Z');
    expect(p.body.shipments.map((x: any) => x.awbNo)).toContain(s.body.awbNo);
  });

  it('CSB V details typed on the AWB stand in for the customer', async () => {
    const items = [{ description: 'Shirt', hsCode: '61091000', quantity: 1, unitValue: 10 }];
    // customer in the seed has no IEC / AD code / LUT, so CSB V is refused ...
    const no = await book({ exportType: 'COMMERCIAL', csbForm: 'CSB_V', items });
    expect(no.status).toBe(400);
    expect(no.body.message).toContain('CSB V');
    // ... until the AWB carries them
    const ok = await book({
      exportType: 'COMMERCIAL', csbForm: 'CSB_V', items,
      bookingExtra: { csbv: { iec: 'ABCDE12345', gstin: '07ABCDE1234F1Z5', bankAdCode: '0510001', bankAccount: '123456', bankIfsc: 'HDFC0001234', lutNo: 'AD070000001', lutTill: '2099-03-31', isEcommerce: false } },
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.csbForm).toBe('CSB_V');
    const ifsc = await book({ bookingExtra: { csbv: { bankIfsc: 'BAD' } } });
    expect(ifsc.status).toBe(400);
  });
});

import { describe, expect, it } from 'vitest';
import { taxModeOf } from '../invoices/invoices.module';
import { billingSwitches } from './billing-switches';
import { computeRate, computeWeights } from './rate-engine';

const slabs = [{ fromWeight: 0, toWeight: 100, type: 'PER_KG' as const, rate: 100 }];
const boxes = [
  { length: 10, breadth: 10, height: 10, weight: 1.2 },
  { length: 50, breadth: 40, height: 30, weight: 2 }, // 12 kg volumetric
];
const cust = (on: Record<string, boolean>, rev = 2) => ({ switches: { ...on, _rev: rev } });

describe('weight switches in the rate engine', () => {
  it('actual weight only, line rounding and no total rounding', () => {
    const base = { boxes, volumetricDivisor: 5000, rounding: 0.5 };
    expect(computeWeights(base).chargeableWeight.toNumber()).toBe(12.5); // 0.2 + 12 = 12.2 vol vs 3.2 actual -> 12.5
    expect(computeWeights({ ...base, actualOnly: true }).chargeableWeight.toNumber()).toBe(3.5);
    expect(computeWeights({ ...base, actualOnly: true, noTotalRounding: true }).chargeableWeight.toNumber()).toBe(3.2);
    // line-wise, each line rounded to 1 kg: 2 + 12 = 14
    expect(computeWeights({ ...base, lineWise: true, lineRounding: 1 }).chargeableWeight.toNumber()).toBe(14);
  });

  it('volumetric rounded up to 3 decimals', () => {
    const w = computeWeights({ boxes: [{ length: 11, breadth: 11, height: 11, weight: 0.1 }], volumetricDivisor: 5000, rounding: 0, volUp3: true });
    expect(w.volumetricWeight.toNumber()).toBe(0.267); // 0.2662
  });

  it('parcel-wise and average freight, FSC only on freight', () => {
    const w = computeWeights({ boxes, volumetricDivisor: 5000, rounding: 1, lineWise: true });
    const contract = { basis: 'WEIGHT' as const, minFreight: 0, fscPercent: 10, slabs: [{ fromWeight: 0, toWeight: 5, type: 'FLAT' as const, rate: 500 }, { fromWeight: 5, toWeight: 100, type: 'PER_KG' as const, rate: 100 }], charges: [{ code: 'X', name: 'X', basis: 'FIXED', amount: 100, applyFsc: true }] };
    expect(computeRate(contract, w).freight.toNumber()).toBe(1400); // 14 kg x 100
    expect(computeRate(contract, w, 0, { freight: 'PARCEL' }).freight.toNumber()).toBe(1700); // 500 + 1200
    expect(computeRate(contract, w, 0, { freight: 'AVERAGE' }).freight.toNumber()).toBe(1400); // 7 kg x 100 x 2
    expect(computeRate(contract, w).fuelSurcharge.toNumber()).toBe(150);
    expect(computeRate(contract, w, 0, { fscOnCharges: false }).fuelSurcharge.toNumber()).toBe(140);
    expect(computeRate({ basis: 'WEIGHT', minFreight: 0, slabs }, w).freight.toNumber()).toBe(1400);
  });
});

describe('billing switches', () => {
  it('maps customer / service / vendor switches to each side', () => {
    const b = billingSwitches(
      cust({ calculate_billing_on_actual_weight: true, disable_fsc_other_charge: true, dont_round_chargeable_wt_total: true }),
      { switches: { chg_wt_per_item_pur: true, half_round_off_chg_wt_pur: true, calculate_freight_parcel_wise: true } },
      { switches: { roundup_vol_wt_to_three_decimal: true } },
    );
    expect(b.sale).toMatchObject({ actualOnly: true, noTotalRounding: true });
    expect(b.sale.lineWise).toBeUndefined();
    expect(b.purchase).toMatchObject({ lineWise: true, lineRounding: 0.5, volUp3: true });
    expect(b.saleRate).toEqual({ freight: 'PARCEL', fscOnCharges: false });
    expect(b.saleFsc).toBe(false); // switches saved now and "FSC applicable" not ticked
  });

  it('"applicable" switches stay on for never-saved and older saved customers', () => {
    expect(billingSwitches({}, {}, {}).saleFsc).toBe(true);
    expect(billingSwitches({ switches: {} }, {}, {}).saleFsc).toBe(true); // saved before switches version 2
    expect(billingSwitches(cust({ is_fsc_apply: true }), {}, {}).saleFsc).toBe(true);
  });
});

describe('invoice tax switches', () => {
  it('picks the tax mode', () => {
    expect(taxModeOf({})).toEqual({ taxMode: 'GST', roundTotal: false });
    expect(taxModeOf({ switches: {} }).taxMode).toBe('GST');
    expect(taxModeOf(cust({})).taxMode).toBe('NONE');
    expect(taxModeOf(cust({ is_gst_apply: true })).taxMode).toBe('GST');
    expect(taxModeOf(cust({ is_gst_apply: true, reverse_charge_mechanism_gst: true })).taxMode).toBe('RCM');
    expect(taxModeOf(cust({ is_lut_apply: true })).taxMode).toBe('LUT');
    expect(taxModeOf(cust({ is_gst_apply: true, sez_igst: true })).taxMode).toBe('SEZ_IGST');
    expect(taxModeOf(cust({ is_gst_apply: true })).roundTotal).toBe(true);
    expect(taxModeOf(cust({ is_gst_apply: true, dont_round_invoice_total: true })).roundTotal).toBe(false);
  });
});

import { splitCodes, zoneByFor } from './billing-switches';
import { websiteTracking } from '../tracking/tracking.module';

describe('zone switches', () => {
  it('picks where the destination zone comes from', () => {
    expect(zoneByFor('CUSTOMER', {}, {})).toBe('COUNTRY');
    expect(zoneByFor('CUSTOMER', { switches: { fetch_pincode_zone: true } }, {})).toBe('PINCODE');
    expect(zoneByFor('VENDOR', { switches: { fetch_zone_from_state: true } }, {})).toBe('STATE');
    const sv = { customerDestZoneBy: 'STATE', vendorDestZoneBy: 'PINCODE', switches: { fetch_customer_dest_zone: true, fetch_pincode_zone: true } };
    expect(zoneByFor('CUSTOMER', sv, {})).toBe('STATE');
    expect(zoneByFor('VENDOR', sv, {})).toBe('PINCODE'); // service pincode switch
    expect(zoneByFor('VENDOR', {}, { vendorDestZoneBy: 'STATE', switches: { fetch_vendor_dest_zone: true } })).toBe('STATE');
    expect(splitCodes('z1, Z2;z3')).toEqual(['Z1', 'Z2', 'Z3']);
    expect(splitCodes(['a'])).toEqual(['A']);
  });
});

describe('tracking website switches', () => {
  const s = { forwardingNo: '7777', forwardingNo2: '8888', hasPod: true };
  it('forwarding no., link and POD', () => {
    expect(websiteTracking(s, {}, { trackingUrl: 'https://t.example/?n={no}' }, {})).toEqual({ forwardingNo: '7777', forwardingLink: 'https://t.example/?n=7777', showPod: false });
    expect(websiteTracking(s, {}, { switches: { send_forwarding_no_2_in_website: true, dont_show_link_on_click: true }, trackingUrl: 'https://t.example/' }, {})).toMatchObject({ forwardingNo: '8888', forwardingLink: null });
    expect(websiteTracking(s, {}, { switches: { hide_forwarding_no_from_website: true } }, {}).forwardingNo).toBeNull();
    expect(websiteTracking(s, {}, {}, { trackingUrl: 'https://v.example/' }).forwardingLink).toBe('https://v.example/7777');
    expect(websiteTracking(s, { switches: { show_pod_on_website: true } }, {}, {}).showPod).toBe(true);
    expect(websiteTracking(s, { switches: { show_pod_on_website: true } }, {}, { switches: { hide_pod_image_from_website: true } }).showPod).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { originZoneByFor } from '../rates/billing-switches';
import { isLocationRule, isPincodeRule, laneIssue, pincodeVendorSwitch, regionOf } from './route-switches';

const sw = (on: Record<string, boolean>, extra: Record<string, unknown> = {}) => ({ switches: on, ...extra });

describe('route switches', () => {
  it('regions', () => {
    expect(regionOf('gb')).toBe('GB');
    expect(regionOf('DE')).toBe('EU');
    expect(regionOf('IN')).toBe('IN');
    expect(regionOf('AU')).toBe('ROW');
    expect(regionOf('CH')).toBe('ROW');
  });

  it('lanes: none ticked = any lane; ticked = only those', () => {
    expect(laneIssue({}, 'X', 'IN', 'AU')).toBeNull();
    const s = sw({ in_to_gb: true, gb_to_eu: true });
    expect(laneIssue(s, 'X', 'IN', 'GB')).toBeNull();
    expect(laneIssue(s, 'X', 'GB', 'FR')).toBeNull();
    expect(laneIssue(s, 'X', 'IN', 'AU')).toMatch(/does not run IN to rest of world. It runs: GB to EU, IN to GB/);
  });

  it('pincode vendor switch by AWB kind', () => {
    const all = sw({ get_vendor_pincode_weight_wise: true, get_vendor_pincode_weight_wise_domestic: true, get_vendor_pincode_weight_wise_ecommerce: true });
    expect(pincodeVendorSwitch(all, 'IN', 'AU')).toBe('international');
    expect(pincodeVendorSwitch(all, 'IN', 'IN')).toBe('domestic');
    expect(pincodeVendorSwitch(all, 'IN', 'IN', 500)).toBe('e-commerce');
    expect(pincodeVendorSwitch(sw({ get_vendor_pincode_weight_wise: true }), 'IN', 'IN')).toBeNull();
    expect(pincodeVendorSwitch(sw({ get_vendor_pincode_weight_wise_ecommerce: true }), 'IN', 'IN')).toBeNull();
  });

  it('rule kinds', () => {
    expect(isPincodeRule({ destPincodes: ['2000'] })).toBe(true);
    expect(isPincodeRule({ destPincodes: [] })).toBe(false);
    expect(isLocationRule({ originStates: ['DELHI'] })).toBe(true);
    expect(isLocationRule({ destStates: ['NSW'] })).toBe(false);
  });

  it('origin zone basis', () => {
    expect(originZoneByFor('CUSTOMER', {}, {})).toBe('COUNTRY');
    expect(originZoneByFor('CUSTOMER', sw({ fetch_customer_ori_zone: true }, { customerOriginZoneBy: 'STATE' }), {})).toBe('STATE');
    expect(originZoneByFor('CUSTOMER', sw({ fetch_customer_ori_zone: true }, { customerOriginZoneBy: 'VENDOR' }), {})).toBe('COUNTRY');
    expect(originZoneByFor('VENDOR', {}, sw({ fetch_vendor_ori_zone: true }, { vendorOriginZoneBy: 'PINCODE' }))).toBe('PINCODE');
    expect(originZoneByFor('VENDOR', sw({ fetch_customer_ori_zone: true }, { customerOriginZoneBy: 'STATE' }), {})).toBe('COUNTRY');
  });
});

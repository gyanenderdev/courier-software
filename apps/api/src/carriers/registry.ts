import { HplAdapter } from './adapters/hpl.adapter';
import { ManualAdapter } from './adapters/manual.adapter';
import { MockAdapter } from './adapters/mock.adapter';
import { SkynetAdapter } from './adapters/skynet.adapter';
import { StarDoorToDoorAdapter } from './adapters/stardoortodoor.adapter';
import { CarrierAdapter } from './types';

/**
 * To add a carrier: write a class implementing CarrierAdapter (usually by
 * extending AggregatorAdapter), add it here, set Vendor.carrierCode to its
 * code and fill CARRIER_<PROFILE>_* in .env. Nothing else changes.
 */
export const ADAPTERS: CarrierAdapter[] = [
  new ManualAdapter(),
  new MockAdapter(),
  new HplAdapter(),
  new SkynetAdapter(),
  new StarDoorToDoorAdapter(),
];

const byCode = new Map(ADAPTERS.map((a) => [a.code, a]));

export function getAdapter(code: string): CarrierAdapter | undefined {
  return byCode.get(code);
}

import { CarrierAdapter, CarrierError } from '../types';

/**
 * For vendors without an API (co-loaders, own network). The forwarding number
 * is typed in by operations and tracking events are added by hand.
 */
export class ManualAdapter implements CarrierAdapter {
  readonly code = 'manual';
  readonly name = 'Manual (no API)';
  readonly capabilities = { booking: false, label: false, tracking: false, cancel: false };
  readonly requiredCredentials: string[] = [];

  async createShipment(): Promise<never> {
    throw new CarrierError('This vendor has no API. Enter the forwarding number manually.', this.code);
  }

  async track() {
    return [];
  }
}

import { CarrierContext, CarrierShipment } from '../types';
import { AggregatorAdapter, portalBookingPayload } from './aggregator-base';

/** Star Door to Door (online.stardoortodoor.com) - UPS Saver. Spec to be confirmed with Star Door to Door. */
export class StarDoorToDoorAdapter extends AggregatorAdapter {
  readonly code = 'stardoortodoor';
  readonly name = 'Star Door to Door';
  protected readonly endpoints = { login: '/api/login', book: '/api/shipment/create', track: '/api/shipment/track' };

  protected bookingPayload(ctx: CarrierContext, s: CarrierShipment) {
    return portalBookingPayload(ctx, s);
  }
}

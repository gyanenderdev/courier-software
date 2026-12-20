import { CarrierContext, CarrierShipment } from '../types';
import { AggregatorAdapter, portalBookingPayload } from './aggregator-base';

/** HPL Logistics (online.hpllogistics.co) - FedEx / DHL / UAE self services. Spec to be confirmed with HPL. */
export class HplAdapter extends AggregatorAdapter {
  readonly code = 'hpl';
  readonly name = 'HPL Logistics';
  protected readonly endpoints = { login: '/api/login', book: '/api/shipment/create', track: '/api/shipment/track' };

  protected bookingPayload(ctx: CarrierContext, s: CarrierShipment) {
    return portalBookingPayload(ctx, s);
  }
}

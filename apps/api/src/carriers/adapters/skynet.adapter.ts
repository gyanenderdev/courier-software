import { CarrierContext, CarrierShipment } from '../types';
import { AggregatorAdapter } from './aggregator-base';

/** Skynet Worldwide Express - SkyLink (skylink.skynetww.com), e.g. AU Sky Saver. Spec to be confirmed with Skynet. */
export class SkynetAdapter extends AggregatorAdapter {
  readonly code = 'skynet';
  readonly name = 'Skynet (SkyLink)';
  readonly requiredCredentials = ['BASE_URL', 'USERNAME', 'PASSWORD', 'ACCOUNT_NO'];
  protected readonly endpoints = { login: '/api/auth/token', book: '/api/shipments', track: '/api/tracking' };

  protected bookingPayload(ctx: CarrierContext, s: CarrierShipment) {
    const party = (a: CarrierShipment['shipper']) => ({
      Name: a.name,
      Company: a.company ?? a.name,
      Phone: a.phone,
      Email: a.email ?? '',
      Address1: a.line1,
      Address2: a.line2 ?? '',
      City: a.city,
      State: a.state ?? '',
      PostCode: a.pincode ?? '',
      CountryCode: a.country,
    });
    return {
      AccountNumber: ctx.credentials.values.account_no,
      ShipperReference: s.awbNo,
      ServiceCode: s.serviceCode,
      ShipmentType: s.docType === 'DOX' ? 'DOC' : 'NONDOC',
      Shipper: party(s.shipper),
      Consignee: party(s.consignee),
      Pieces: s.boxes.length
        ? s.boxes.map((b) => ({ Weight: b.weight, Length: b.length, Width: b.breadth, Height: b.height }))
        : [{ Weight: s.actualWeight, Length: 0, Width: 0, Height: 0 }],
      Contents: s.contents ?? s.items.map((i) => i.description).join(', '),
      CustomsValue: s.declaredValue,
      Currency: s.currency,
      Items: s.items.map((i) => ({ Description: i.description, HSCode: i.hsCode ?? '', Quantity: i.quantity, UnitValue: i.unitValue })),
    };
  }
}

import { createHash } from 'node:crypto';
import { CarrierAdapter, CarrierShipment, TrackingResult } from '../types';

/**
 * Fake carrier for local development and tests: books instantly, returns a tiny
 * PDF label and a predictable tracking history. Enabled only when
 * CARRIER_MOCK_ENABLED=true.
 */
const MINI_PDF = Buffer.from(
  '%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj ' +
    '3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 288 432]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF',
).toString('base64');

export class MockAdapter implements CarrierAdapter {
  readonly code = 'mock';
  readonly name = 'Mock carrier (testing only)';
  readonly capabilities = { booking: true, label: true, tracking: true, cancel: true };
  readonly requiredCredentials: string[] = ['ENABLED'];

  async createShipment(_ctx: unknown, s: CarrierShipment) {
    const digits = BigInt('0x' + createHash('sha1').update(s.awbNo).digest('hex').slice(0, 12)) % 10n ** 12n;
    return { forwardingNo: 'MOCK' + digits.toString().padStart(12, '0'), labels: [{ format: 'PDF' as const, data: MINI_PDF }] };
  }

  async track(_ctx: unknown, forwardingNos: string[]): Promise<TrackingResult[]> {
    const base = new Date('2026-01-01T10:00:00Z').getTime();
    return forwardingNos.map((fwd) => ({
      forwardingNo: fwd,
      delivered: false,
      events: [
        { code: 'PICKED_UP', description: 'Shipment picked up', location: 'NEW DELHI', eventAt: new Date(base), externalKey: `${fwd}-1` },
        { code: 'IN_TRANSIT', description: 'Departed origin facility', location: 'NEW DELHI', eventAt: new Date(base + 6 * 3600e3), externalKey: `${fwd}-2` },
      ],
    }));
  }

  async cancel() {}

  async testConnection() {
    return 'Mock carrier is enabled';
  }
}

import {
  BookingResult,
  CarrierAdapter,
  CarrierContext,
  CarrierError,
  CarrierShipment,
  Label,
  TrackingResult,
} from '../types';
import { mapStatusText } from '../status-map';

/**
 * Shared flow for aggregator portals (HPL, Star Door to Door, Skynet):
 *   1. get a token with username/password (cached until it expires)
 *   2. POST the shipment, read back forwarding number + label
 *   3. POST/GET tracking for a list of forwarding numbers
 *
 * IMPORTANT: the endpoint paths and JSON field names in the subclasses are a
 * first draft. Each aggregator must send us its API document (and test
 * credentials). Only the `endpoints`, `bookingPayload`, `parseBooking`,
 * `parseTracking` parts change when we wire the real spec; nothing else in the
 * system needs to change.
 */
export abstract class AggregatorAdapter implements CarrierAdapter {
  abstract readonly code: string;
  abstract readonly name: string;
  readonly capabilities = { booking: true, label: true, tracking: true, cancel: false };
  readonly requiredCredentials = ['BASE_URL', 'USERNAME', 'PASSWORD'];

  protected abstract readonly endpoints: { login: string; book: string; track: string };

  private tokens = new Map<string, { token: string; expiresAt: number }>();

  protected url(ctx: CarrierContext, path: string) {
    const base = (ctx.credentials.baseUrl ?? '').replace(/\/+$/, '');
    if (!base) throw new CarrierError('BASE_URL is not configured', this.code);
    return base + path;
  }

  protected async token(ctx: CarrierContext, fresh = false): Promise<string> {
    const cacheKey = ctx.credentials.profile;
    const cached = this.tokens.get(cacheKey);
    if (!fresh && cached && cached.expiresAt > Date.now() + 60_000) return cached.token;
    const v = ctx.credentials.values;
    const { data } = await ctx.http.request<Record<string, any>>({
      method: 'POST',
      url: this.url(ctx, this.endpoints.login),
      body: { username: v.username, password: v.password, customer_code: v.customer_code, company_id: v.company_id },
    });
    const token = data?.token ?? data?.access_token ?? data?.data?.token;
    if (!token) throw new CarrierError('Login did not return a token', this.code, data);
    const ttlSec = Number(data?.expires_in ?? 3600);
    this.tokens.set(cacheKey, { token, expiresAt: Date.now() + ttlSec * 1000 });
    return token;
  }

  protected abstract bookingPayload(ctx: CarrierContext, s: CarrierShipment): unknown;

  protected parseBooking(data: any): BookingResult {
    const d = data?.data ?? data;
    const forwardingNo = d?.forwarding_no ?? d?.awb_no ?? d?.tracking_number ?? d?.awb;
    if (!forwardingNo) {
      throw new CarrierError(d?.message ?? data?.message ?? 'Booking failed: no forwarding number returned', this.code, data);
    }
    const labels: Label[] = [];
    const label = d?.label ?? d?.label_pdf ?? d?.labels?.[0];
    if (typeof label === 'string' && label.length > 0) labels.push({ format: 'PDF', data: label });
    return { forwardingNo: String(forwardingNo), labels, carrierReference: d?.reference, raw: undefined };
  }

  protected parseTracking(data: any): TrackingResult[] {
    const list: any[] = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [data?.data ?? data];
    return list
      .filter((t) => t)
      .map((t) => {
        const fwd = String(t.forwarding_no ?? t.awb_no ?? t.tracking_number ?? '');
        const events = (t.events ?? t.tracking ?? t.scans ?? []).map((e: any, i: number) => {
          const description = String(e.description ?? e.status ?? e.activity ?? '');
          const eventAt = new Date(e.datetime ?? e.date_time ?? `${e.date ?? ''} ${e.time ?? ''}`.trim());
          return {
            code: mapStatusText(description),
            description,
            location: e.location ?? e.city ?? undefined,
            eventAt: isNaN(eventAt.getTime()) ? new Date() : eventAt,
            externalKey: `${fwd}|${e.datetime ?? e.date ?? i}|${description}`.slice(0, 190),
          };
        });
        const delivered = events.some((e: { code: string }) => e.code === 'DELIVERED');
        return {
          forwardingNo: fwd,
          events,
          delivered,
          deliveredAt: delivered ? events.find((e: { code: string }) => e.code === 'DELIVERED')?.eventAt : undefined,
          podUrl: t.pod_url ?? t.pod ?? undefined,
        };
      });
  }

  /** Logs in with a fresh token request; nothing is booked. */
  async testConnection(ctx: CarrierContext): Promise<string> {
    await this.token(ctx, true);
    return 'Login OK';
  }

  async createShipment(ctx: CarrierContext, s: CarrierShipment): Promise<BookingResult> {
    const token = await this.token(ctx);
    const { data } = await ctx.http.request({
      method: 'POST',
      url: this.url(ctx, this.endpoints.book),
      headers: { Authorization: `Bearer ${token}` },
      body: this.bookingPayload(ctx, s),
      timeoutMs: 60_000,
    });
    return this.parseBooking(data);
  }

  async track(ctx: CarrierContext, forwardingNos: string[]): Promise<TrackingResult[]> {
    if (!forwardingNos.length) return [];
    const token = await this.token(ctx);
    const { data } = await ctx.http.request({
      method: 'POST',
      url: this.url(ctx, this.endpoints.track),
      headers: { Authorization: `Bearer ${token}` },
      body: { awb_numbers: forwardingNos },
    });
    return this.parseTracking(data);
  }
}

/** Common booking body for the online.* booking portals (HPL, Star Door to Door). */
export function portalBookingPayload(ctx: CarrierContext, s: CarrierShipment) {
  const v = ctx.credentials.values;
  const addr = (a: CarrierShipment['shipper']) => ({
    name: a.name,
    company: a.company ?? '',
    phone: a.phone,
    email: a.email ?? '',
    address1: a.line1,
    address2: a.line2 ?? '',
    city: a.city,
    state: a.state ?? '',
    pincode: a.pincode ?? '',
    country: a.country,
    tax_id: a.taxId ?? '',
  });
  return {
    customer_code: v.customer_code,
    company_id: v.company_id,
    reference_no: s.awbNo,
    booking_date: s.bookingDate.toISOString().slice(0, 10),
    service_code: s.serviceCode,
    shipment_type: s.docType,
    shipper: addr(s.shipper),
    consignee: addr(s.consignee),
    pieces: s.pieces,
    actual_weight: s.actualWeight,
    chargeable_weight: s.chargeableWeight,
    boxes: s.boxes.map((b) => ({ length: b.length, width: b.breadth, height: b.height, weight: b.weight })),
    items: s.items.map((i) => ({ description: i.description, hs_code: i.hsCode ?? '', qty: i.quantity, unit_value: i.unitValue })),
    declared_value: s.declaredValue,
    currency: s.currency,
    contents: s.contents ?? '',
  };
}

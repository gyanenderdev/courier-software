/**
 * Carrier adapter contract. Every carrier or aggregator (HPL, Skynet, Star Door
 * to Door, and later DHL/FedEx/UPS direct...) is one class implementing this.
 * The rest of the system only talks to this interface.
 */

export interface Address {
  name: string;
  company?: string;
  phone: string;
  email?: string;
  line1: string;
  line2?: string;
  city: string;
  state?: string;
  pincode?: string;
  country: string; // ISO-2
  taxId?: string; // GSTIN / VAT / EORI / KYC id
}

export interface CarrierShipment {
  awbNo: string; // our AWB number, sent as the customer reference
  bookingDate: Date;
  serviceCode: string; // carrier/aggregator product code (Service.carrierServiceCode)
  docType: 'DOX' | 'NDOX';
  shipper: Address;
  consignee: Address;
  pieces: number;
  actualWeight: number;
  chargeableWeight: number;
  boxes: { length: number; breadth: number; height: number; weight: number }[];
  items: { description: string; hsCode?: string; quantity: number; unitValue: number }[];
  declaredValue: number;
  currency: string;
  contents?: string;
  referenceNo?: string;
}

export interface Credentials {
  profile: string;
  baseUrl?: string;
  /** All CARRIER_<PROFILE>_* variables, keyed by the suffix in lower case (username, password, customer_code...). */
  values: Record<string, string>;
}

export interface CarrierContext {
  credentials: Credentials;
  /** Every outbound call goes through this so it is logged (with secrets masked). */
  http: CarrierHttp;
}

export interface CarrierHttp {
  request<T = unknown>(opts: {
    method: 'GET' | 'POST' | 'PUT' | 'DELETE';
    url: string;
    headers?: Record<string, string>;
    body?: unknown;
    form?: Record<string, string>;
    timeoutMs?: number;
  }): Promise<{ status: number; data: T }>;
}

export interface Label {
  format: 'PDF' | 'PNG' | 'ZPL';
  /** base64 encoded */
  data: string;
}

export interface BookingResult {
  forwardingNo: string;
  labels: Label[];
  carrierReference?: string;
  raw?: unknown;
}

/** Our internal event codes. Adapters map carrier status text to one of these. */
export type EventCode =
  | 'BOOKED'
  | 'PICKED_UP'
  | 'IN_TRANSIT'
  | 'CUSTOMS'
  | 'ARRIVED'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'EXCEPTION'
  | 'RTO'
  | 'OTHER';

export interface CarrierEvent {
  code: EventCode;
  description: string;
  location?: string;
  eventAt: Date;
  /** Stable per carrier event, used to avoid saving the same event twice. */
  externalKey: string;
}

export interface TrackingResult {
  forwardingNo: string;
  events: CarrierEvent[];
  delivered: boolean;
  deliveredAt?: Date;
  podUrl?: string;
}

export interface CarrierCapabilities {
  booking: boolean;
  label: boolean;
  tracking: boolean;
  cancel: boolean;
}

export interface CarrierAdapter {
  readonly code: string;
  readonly name: string;
  readonly capabilities: CarrierCapabilities;
  /** Env variable suffixes this adapter needs, e.g. ['BASE_URL', 'USERNAME', 'PASSWORD']. */
  readonly requiredCredentials: string[];

  createShipment(ctx: CarrierContext, shipment: CarrierShipment): Promise<BookingResult>;
  track(ctx: CarrierContext, forwardingNos: string[]): Promise<TrackingResult[]>;
  cancel?(ctx: CarrierContext, forwardingNo: string): Promise<void>;
  /** Checks the API answers and the credentials work (usually a login). Books nothing. */
  testConnection?(ctx: CarrierContext): Promise<string>;
}

export class CarrierError extends Error {
  constructor(
    message: string,
    readonly carrier: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export class CarrierNotConfiguredError extends CarrierError {}

import { CreateShipmentInput } from './shipments.schemas';

/** Columns of the bulk booking CSV. Only the starred ones are required. */
export const IMPORT_COLUMNS = [
  'awb_no', 'customer_code*', 'service_code*', 'booking_date', 'reference_no', 'doc_type',
  'shipper_name*', 'shipper_company', 'shipper_phone*', 'shipper_address1*', 'shipper_address2', 'shipper_city*', 'shipper_state', 'shipper_pincode', 'shipper_country*', 'shipper_tax_id',
  'consignee_name*', 'consignee_company', 'consignee_phone*', 'consignee_email', 'consignee_address1*', 'consignee_address2', 'consignee_city*', 'consignee_state', 'consignee_pincode', 'consignee_country*', 'consignee_tax_id',
  'pieces', 'weight*', 'length', 'breadth', 'height', 'declared_value', 'currency', 'contents', 'hs_code', 'payment_mode',
] as const;

export const IMPORT_SAMPLE = [
  '', 'C0001', 'HPL-FEDEX-IP', '2026-12-20', 'INV-101', 'NDOX',
  'Ravi Kumar', 'Demo Exports', '9999999999', 'Okhla Phase 1', '', 'New Delhi', 'Delhi', '110020', 'IN', '',
  'John Smith', '', '+61400000000', '', '1 George St', '', 'Sydney', 'NSW', '2000', 'AU', '',
  '1', '2.5', '30', '20', '15', '5000', 'INR', 'Cotton shirts', '6205', 'CREDIT',
];

const opt = (v: string | undefined) => (v ? v : undefined);
const num = (v: string | undefined) => (v ? Number(v) : undefined);

/** Turns one CSV row into the booking body (customer/service still as codes). */
export function rowToBooking(r: Record<string, string>): { customerCode: string; serviceCode: string; body: Omit<CreateShipmentInput, 'customerId' | 'serviceId'> } {
  const party = (p: 'shipper' | 'consignee') => ({
    name: r[`${p}_name`],
    company: opt(r[`${p}_company`]),
    phone: r[`${p}_phone`],
    email: opt(r[`${p}_email`]),
    line1: r[`${p}_address1`],
    line2: opt(r[`${p}_address2`]),
    city: r[`${p}_city`],
    state: opt(r[`${p}_state`]),
    pincode: opt(r[`${p}_pincode`]),
    country: (r[`${p}_country`] ?? '').toUpperCase(),
    taxId: opt(r[`${p}_tax_id`]),
  });
  const pieces = num(r.pieces) ?? 1;
  const weight = num(r.weight) ?? 0;
  const dims = r.length && r.breadth && r.height;
  const boxes = dims
    ? Array.from({ length: pieces }, () => ({ length: Number(r.length), breadth: Number(r.breadth), height: Number(r.height), weight: weight / pieces }))
    : [];
  return {
    customerCode: (r.customer_code ?? '').toUpperCase(),
    serviceCode: (r.service_code ?? '').toUpperCase(),
    body: {
      awbNo: opt(r.awb_no)?.toUpperCase(),
      bookingDate: r.booking_date ? new Date(r.booking_date) : undefined,
      referenceNo: opt(r.reference_no),
      docType: r.doc_type?.toUpperCase() === 'DOX' ? 'DOX' : 'NDOX',
      shipper: party('shipper') as any,
      consignee: party('consignee') as any,
      pieces,
      actualWeight: weight,
      boxes,
      items: r.contents ? [{ description: r.contents, hsCode: opt(r.hs_code), quantity: 1, unitValue: num(r.declared_value) ?? 0, unit: 'PCS' }] : [],
      declaredValue: num(r.declared_value) ?? 0,
      currency: (r.currency || 'INR').toUpperCase(),
      contents: opt(r.contents),
      paymentMode: (['CREDIT', 'CASH', 'TOPAY'].includes((r.payment_mode ?? '').toUpperCase()) ? r.payment_mode.toUpperCase() : 'CREDIT') as any,
      bookWithCarrier: false,
    },
  };
}

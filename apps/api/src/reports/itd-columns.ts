/**
 * More report columns from ITD Report Master (report_masters/add). ITD has ~880 columns in
 * sections (General, Shipper, Consignee, Weights, Manifest, DRS, Customer / Vendor billing,
 * Payment, POD, Free form, Delivery, Blank, Stage TAT, Material, charges). These are the ones
 * our data can fill; the charge columns are made from the charge master at run time.
 */
import { istDay } from './aggregate';

/** Lookups loaded once per run (users, hubs, vendors by id). */
export type ReportCtx = { users: Map<string, { name: string; email: string }>; hubs: Map<string, { code: string; name: string }>; vendors: Map<string, { code: string; name: string }>; companies: Map<string, { code: string; name: string }> };
export const EMPTY_CTX: ReportCtx = { users: new Map(), hubs: new Map(), vendors: new Map(), companies: new Map() };
type Col = { key: string; label: string; group: string; cost?: boolean; num?: boolean; get: (s: any, ctx: ReportCtx) => unknown };

const x = (s: any) => (s.bookingExtra ?? {}) as Record<string, any>;
const a = (j: unknown) => (j ?? {}) as Record<string, any>;
const day = (d: Date | null | undefined) => (d ? istDay(d) : '');
const time = (d: Date | null | undefined) => (d ? new Date(d.getTime() + 330 * 60_000).toISOString().slice(11, 16) : '');
const n = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));
const hours = (from?: Date | null, to?: Date | null) => (from && to ? Math.round(((to.getTime() - from.getTime()) / 3_600_000) * 10) / 10 : null);
const C = (group: string, key: string, label: string, get: Col['get'], extra: Partial<Col> = {}): Col => ({ key, label, group, get, ...extra });
const N = (group: string, key: string, label: string, get: Col['get'], extra: Partial<Col> = {}): Col => C(group, key, label, (s, c) => n(get(s, c)), { num: true, ...extra });
const X = (group: string, key: string, label: string) => C(group, `x_${key}`, label, (s) => { const v = x(s)[key]; return v === true ? 'Yes' : v ?? ''; });
const sale = (s: any) => a(a(s.rateBreakup).sale);
const purchase = (s: any) => a(a(s.rateBreakup).purchase);
const latest = (s: any) => (s.events ?? [])[0] as { code: string; description: string; eventAt: Date; location?: string } | undefined;
const drsItem = (s: any) => (s.drsItems ?? [])[0];
const full = (p: any) => [p.line1, p.line2, p.line3, p.city, p.state, p.pincode, p.country].filter(Boolean).join(', ');

export const ITD_REPORT_COLUMNS: Col[] = [
  // GENERAL
  C('AWB', 'srNo', 'Sr. No.', () => ''), // filled by the runner
  C('AWB', 'awbAndCustomerCode', 'AWB no. & customer code', (s) => `${s.awbNo} ${s.customer.code}`),
  C('AWB', 'awbAndCustomerName', 'AWB no. & customer name', (s) => `${s.awbNo} ${s.customer.name}`),
  C('AWB', 'bookingDateTime', 'Booking date time', (s) => `${day(s.bookingDate)} ${time(s.bookingDate)}`),
  C('AWB', 'createdDate', 'Created date', (s) => day(s.createdAt)),
  C('AWB', 'createdBy', 'Created by', (s, c) => c.users.get(s.createdById)?.name ?? ''),
  C('AWB', 'creatorEmail', 'Creator email', (s, c) => c.users.get(s.createdById)?.email ?? ''),
  C('AWB', 'awbState', 'AWB state', (s) => (s.onHold ? 'HOLD' : s.status === 'CANCELLED' ? 'VOID' : s.status === 'RTO' ? 'RTO' : 'ACTIVE')),
  C('AWB', 'eventDesc', 'Event description', (s) => latest(s)?.description ?? ''),
  C('AWB', 'eventDate', 'Event date', (s) => day(latest(s)?.eventAt)),
  C('AWB', 'eventTime', 'Event time', (s) => time(latest(s)?.eventAt)),
  C('AWB', 'eventLocation', 'Event location', (s) => latest(s)?.location ?? ''),
  C('AWB', 'eventType', 'Event type', (s) => latest(s)?.code ?? ''),
  C('AWB', 'companyName', 'Company name', (s, c) => c.companies.get(s.companyId)?.name ?? ''),
  C('AWB', 'salesmanName', 'Salesman name', (s, c) => c.users.get(s.salesmanId)?.name ?? ''),
  C('AWB', 'pickupBoy', 'Pickup boy', (s, c) => c.users.get(x(s).pickupBoyId)?.name ?? ''),
  C('AWB', 'pickupNo', 'Pickup request no.', (s) => s.pickupRequest?.pickupNo ?? ''),
  C('AWB', 'pickupConfirmationNo', 'Pickup confirmation no.', (s) => s.pickupRequest?.commitId ?? ''),
  C('AWB', 'destHubCode', 'Destination hub code', (s, c) => c.hubs.get(x(s).destHubId)?.code ?? ''),
  C('AWB', 'destHubName', 'Destination hub name', (s, c) => c.hubs.get(x(s).destHubId)?.name ?? ''),
  C('AWB', 'originHubName', 'Origin hub name', (s) => s.hub?.name ?? ''),
  C('AWB', 'coVendor', 'Co-vendor', (s, c) => c.vendors.get(x(s).coVendorId)?.code ?? '', { cost: true }),
  C('AWB', 'dispatchType', 'Disp. type', (s) => s.dispatchType ?? ''),
  C('AWB', 'insuranceBy', 'Insurance by', (s) => s.insuranceBy ?? ''),
  C('AWB', 'shipmentValueCurrency', 'Shipment value & currency', (s) => `${n(s.declaredValue) ?? 0} ${s.currency}`),
  C('AWB', 'forwardingNo3', 'Forwarding number 3', (s) => s.forwardingNo3 ?? ''),
  C('AWB', 'commercialInvoiceNo', 'Shipment invoice no.', (s) => s.commercialInvoiceNo ?? ''),
  C('AWB', 'isOdaYes', 'Is ODA', (s) => (s.isOda ? 'Yes' : 'No')),
  C('AWB', 'isRto', 'Is RTO?', (s) => (s.status === 'RTO' ? 'Yes' : 'No')),
  C('AWB', 'isHold', 'Is hold?', (s) => (s.onHold ? 'Yes' : 'No')),
  C('AWB', 'isCsbv', 'Is CSB V shipment?', (s) => (s.csbForm === 'CSB_V' ? 'Yes' : 'No')),
  C('AWB', 'isCommercial', 'Is commercial?', (s) => (s.exportType === 'COMMERCIAL' ? 'Yes' : 'No')),
  C('AWB', 'isInvoiceCreated', 'Is invoice created?', (s) => (s.invoiceId ? 'Yes' : 'No')),
  C('AWB', 'podImage', 'POD image', (s) => (s.podPath ? 'Yes' : '')),
  C('AWB', 'customerEdd', 'Customer EDD', (s) => day(s.expectedDeliveryAt)),
  N('AWB', 'customerCrossEdd', 'Customer crossed EDD days', (s) => (s.expectedDeliveryAt && (s.deliveredAt ?? new Date()) > s.expectedDeliveryAt ? Math.floor(((s.deliveredAt ?? new Date()).getTime() - s.expectedDeliveryAt.getTime()) / 86_400_000) : 0)),
  N('AWB', 'actualCustomerTat', 'Actual customer TAT (days)', (s) => (s.deliveredAt ? Math.round(((s.deliveredAt.getTime() - s.bookingDate.getTime()) / 86_400_000) * 10) / 10 : null)),
  N('AWB', 'masterCustomerTat', 'Master customer TAT (days)', (s) => s.tatDays),
  C('AWB', 'voidDateTime', 'Void date time', (s) => (s.cancelledAt ? `${day(s.cancelledAt)} ${time(s.cancelledAt)}` : '')),
  C('AWB', 'holdReasonText', 'Status reason', (s) => s.holdReason ?? s.cancelReason ?? ''),
  C('AWB', 'inScanTime', 'In-scan time', (s) => time(s.inScannedAt)),
  N('AWB', 'postManifestTransitDays', 'Post-manifest in-transit days', (s) => {
    const m = s.bag?.manifest?.createdAt as Date | undefined;
    return m ? Math.floor(((s.deliveredAt ?? new Date()).getTime() - m.getTime()) / 86_400_000) : null;
  }),
  C('AWB', 'docketAppliedCharges', 'Applied charges', (s) => ((sale(s).charges ?? []) as any[]).map((c) => `${c.code} ${n(c.amount)}`).join('; ')),
  N('AWB', 'freightChargesApi', 'Freight charges (API)', (s) => x(s).freightChargesApi),
  N('AWB', 'perKgRate', 'Per kg rate', (s) => (n(s.chargeableWeight) ? Math.round((Number(s.freight) / Number(s.chargeableWeight)) * 100) / 100 : null)),
  N('AWB', 'profitPerKg', 'Profit per kg', (s) => {
    const cost = n(s.vendorCost ?? s.purchaseAmount);
    return cost === null || !n(s.chargeableWeight) ? null : Math.round(((Number(s.taxableAmount) - cost) / Number(s.chargeableWeight)) * 100) / 100;
  }, { cost: true }),
  N('AWB', 'profitPercent', 'Profit / loss %', (s) => {
    const cost = n(s.vendorCost ?? s.purchaseAmount);
    return cost === null || !Number(s.taxableAmount) ? null : Math.round(((Number(s.taxableAmount) - cost) / Number(s.taxableAmount)) * 10_000) / 100;
  }, { cost: true }),
  N('AWB', 'weightDiff', 'Weight diff (vendor - ours)', (s) => (s.vendorWeight === null ? null : Number(s.vendorWeight) - Number(s.chargeableWeight)), { cost: true }),
  ...([
    ['airline', 'Airline'], ['flightNo', 'Flight (booking)'], ['vehicleNo', 'Vehicle number'], ['vehicleType', 'Vehicle type'], ['driverMobile', 'Driver mobile no.'], ['referenceName', 'Reference name'],
    ['instructions', 'Instructions'], ['billTo', 'Bill to'], ['deliveryChallanNo', 'Delivery challan no.'], ['commitId', 'Commit ID'], ['indentNo', 'Indent no.'], ['department', 'Department'],
    ['sampleOrderNo', 'Sample order no.'], ['lineNo', 'Line no.'], ['warehousingReceiptNo', 'Warehousing receipt no.'], ['doReceiptNo', 'DO receipt no.'], ['deliveryNo', 'Delivery no.'],
    ['igmNo', 'IGM no.'], ['igmDate', 'IGM date'], ['beSbNo', 'B.E./S.B. no.'], ['beSbDate', 'B.E./S.B. date'], ['egmNo', 'EGM no.'], ['egmDate', 'EGM date'], ['tpNo', 'TP no.'], ['tpDate', 'TP date'],
    ['erNo', 'ER no.'], ['ccNo', 'CC no.'], ['ediJobNo', 'EDI job no.'], ['clearingAgent', 'Clearing agent'], ['cbeType', 'CBE type'], ['assessableValue', 'Assessable value'], ['fob', 'FOB'], ['carriage', 'Carriage'],
    ['insuranceType', 'Insurance type'], ['policyNumber', 'Insurance no.'], ['fromInsurance', 'From insurance'], ['toInsurance', 'To insurance'], ['forwardingParty', 'Forwarding party'], ['blueDartTokenNo', 'Blue Dart token number'],
    ['bookingLabelVendor', 'Booking label vendor'], ['totalAwb', 'Total AWB'], ['totalBags', 'Total bags'], ['totalQuantity', 'Total quantity'], ['pickupCount', 'Pickup count'], ['shipmentType', 'Shipment type'],
    ['shippingBillDate', 'Shipping bill date'], ['grNo', 'GR no.'], ['eshipperId', 'eShipper ID'], ['vat', 'VAT'], ['adminCharge', 'Admin charge'], ['extraCharge', 'Extra charge'],
    ['invoiceRemark1', 'Sales invoice remark'], ['invoiceRemark2', 'Sales invoice remark 2'], ['invoiceRemark3', 'Sales invoice remark 3'], ['invoiceRemark4', 'Sales invoice remark 4'],
    ['purchaseInvoiceNo2', 'Vendor invoice number 2'], ['purchaseInvoiceNo3', 'Vendor invoice number 3'], ['purchaseInvoiceNo4', 'Vendor invoice number 4'],
  ] as const).map(([k, l]) => X('AWB', k, l)),
  C('AWB', 'pickupRequestYes', 'Pickup request', (s) => (x(s).pickupRequest || s.pickupRequestId ? 'Yes' : 'No')),
  C('AWB', 'appointmentTime', 'Appointment delivery time', (s) => time(s.appointmentAt)),
  // Customer
  C('Customer', 'accountCode', 'Account code', (s) => s.customer.accountCode ?? ''),
  C('Customer', 'customerType', 'Customer type', (s) => s.customer.customerType ?? ''),
  C('Customer', 'customerCity', 'Customer city', (s) => s.customer.city ?? ''),
  // SHIPPER
  ...([['line1', 'Shipper address 1'], ['line2', 'Shipper address 2'], ['line3', 'Shipper address 3'], ['country', 'Shipper country'], ['email', 'Shipper email'], ['gstinType', 'Shipper KYC type'],
    ['taxId', 'Shipper KYC number'], ['taxId2Type', 'Shipper KYC type 2'], ['taxId2', 'Shipper KYC number 2'], ['dob', 'Shipper DOB'], ['iec', 'IEC no.'], ['phone2', 'Shipper phone 2'], ['whatsapp', 'Shipper WhatsApp']] as const)
    .map(([k, l]) => C('Shipper', `shipper_${k}`, l, (s) => a(s.shipper)[k] ?? '')),
  C('Shipper', 'shipperFullAddress', 'Shipper full address', (s) => full(a(s.shipper))),
  C('Shipper', 'shipperFullContact', 'Shipper full address & contact', (s) => `${full(a(s.shipper))} ${a(s.shipper).phone ?? ''}`.trim()),
  C('Shipper', 'billToDifferent', 'Billing / shipper address different', (s) => (x(s).billingAddress ? 'Yes' : 'No')),
  // CONSIGNEE
  ...([['line3', 'Consignee address 3'], ['country', 'Consignee country'], ['email', 'Consignee email'], ['gstinType', 'Consignee KYC type'], ['taxId', 'Consignee KYC number'], ['dob', 'Consignee DOB'],
    ['houseNumber', 'Consignee house no.'], ['eori', 'Consignee EORI'], ['vatNo', 'Consignee VAT no.'], ['phone2', 'Consignee phone 2']] as const)
    .map(([k, l]) => C('Consignee', `consignee_${k}`, l, (s) => a(s.consignee)[k] ?? '')),
  C('Consignee', 'consigneeFullAddress', 'Consignee full address', (s) => full(a(s.consignee))),
  C('Consignee', 'consigneeFullContact', 'Receiver full address & contact', (s) => `${full(a(s.consignee))} ${a(s.consignee).phone ?? ''}`.trim()),
  // WEIGHTS AND DIMENSIONS
  C('Weight', 'pcsDimensions', 'PCS dimensions', (s) => (s.boxes ?? []).map((b: any) => `${b.count ?? 1}@${n(b.length)}x${n(b.breadth)}x${n(b.height)}`).join('; ')),
  N('Weight', 'highestActualDim', 'Highest actual weight (box)', (s) => Math.max(0, ...(s.boxes ?? []).map((b: any) => Number(b.weight)))),
  N('Weight', 'ctn', 'CTN (boxes)', (s) => (s.boxes ?? []).reduce((t: number, b: any) => t + (b.count ?? 1), 0)),
  // MANIFEST
  C('Manifest', 'runNumber', 'Run number', (s) => s.bag?.manifest?.runNo ?? ''),
  C('Manifest', 'manifestTime', 'Manifest time', (s) => time(s.bag?.manifest?.createdAt)),
  C('Manifest', 'manifestMawb', 'Manifest MAWB no.', (s) => s.bag?.manifest?.mawbNo ?? ''),
  N('Manifest', 'manifestVendorWt', 'Vendor weight (manifest)', (s) => s.bag?.manifest?.vendorWeight, { cost: true }),
  // DRS
  C('DRS', 'runSheetNo', 'Run sheet number', (s) => drsItem(s)?.drs?.drsNo ?? ''),
  C('DRS', 'drsDate', 'DRS date', (s) => day(drsItem(s)?.drs?.date)),
  C('DRS', 'drsTime', 'DRS time', (s) => time(drsItem(s)?.drs?.createdAt)),
  C('DRS', 'runSheetHub', 'Run sheet hub code', (s) => drsItem(s)?.drs?.hub?.code ?? ''),
  C('DRS', 'deliveryGuy', 'Delivery guy', (s) => drsItem(s)?.drs?.deliveryBoy?.name ?? ''),
  C('DRS', 'drsVehicle', 'DRS vehicle number', (s) => drsItem(s)?.drs?.vehicleNo ?? ''),
  C('DRS', 'drsResult', 'DRS result', (s) => drsItem(s)?.result ?? ''),
  C('DRS', 'drsReason', 'Reason for status', (s) => drsItem(s)?.reason ?? ''),
  // CUSTOMER BILLING DETAILS
  N('Billing', 'salesFscPercent', 'Sales FSC %', (s) => sale(s).fscPercent),
  C('Billing', 'isCustomSales', 'Is custom billing', (s) => (s.salesOverride ? 'Yes' : 'No')),
  // VENDOR BILLING DETAILS
  N('Vendor billing', 'vendorFreight', 'Vendor freight', (s) => purchase(s).freight, { cost: true }),
  N('Vendor billing', 'vendorFsc', 'Vendor FSC', (s) => purchase(s).fuelSurcharge, { cost: true }),
  N('Vendor billing', 'vendorFscPercent', 'Purchase FSC %', (s) => purchase(s).fscPercent, { cost: true }),
  N('Vendor billing', 'vendorOther', 'Vendor other charge total', (s) => purchase(s).otherCharges, { cost: true }),
  N('Vendor billing', 'vendorTaxable', 'Vendor taxable amount', (s) => purchase(s).taxableAmount, { cost: true }),
  N('Vendor billing', 'purchaseChargeableWt', 'Purchase chargeable wt', (s) => purchase(s).chargeableWeight ?? s.vendorWeight, { cost: true }),
  C('Vendor billing', 'vendorCostSource', 'Vendor cost source', (s) => s.vendorCostSource ?? '', { cost: true }),
  // PAYMENT DETAILS
  C('Payment', 'einvoiceStatus', 'E-invoice status', (s) => s.invoice?.einvoice?.status ?? ''),
  C('Payment', 'irn', 'IRN no.', (s) => s.invoice?.einvoice?.irn ?? ''),
  C('Payment', 'ackNo', 'Ack no.', (s) => s.invoice?.einvoice?.ackNo ?? ''),
  C('Payment', 'ackDate', 'Ack date', (s) => day(s.invoice?.einvoice?.ackDate)),
  // POD / DELIVERY
  C('Delivery', 'deliveryTime', 'Delivery time', (s) => time(s.deliveredAt)),
  C('Delivery', 'connectionDate', 'Connection date', (s) => day(s.bag?.manifest?.createdAt)),
  C('Delivery', 'expectedTime', 'Expected time', (s) => time(s.expectedDeliveryAt)),
  // FREE FORM (commercial invoice)
  C('Free form', 'itemDescriptions', 'Description', (s) => (s.items ?? []).map((i: any) => i.description).join('; ')),
  C('Free form', 'itemHsCodes', 'HS code', (s) => (s.items ?? []).map((i: any) => i.hsCode).filter(Boolean).join('; ')),
  N('Free form', 'itemQuantity', 'Quantity', (s) => (s.items ?? []).reduce((t: number, i: any) => t + i.quantity, 0)),
  N('Free form', 'itemIgst', 'IGST amount', (s) => (s.items ?? []).reduce((t: number, i: any) => t + Number(i.igstAmount ?? 0), 0)),
  C('Free form', 'incoterms', 'Incoterms', (s) => s.incoterm ?? ''),
  // STAGE TAT (HOURS)
  N('Stage TAT', 'tatBookingToInscan', 'TAT booking to in-scan (hours)', (s) => hours(s.bookingDate, s.inScannedAt)),
  N('Stage TAT', 'tatInscanToManifest', 'TAT in-scan to manifest (hours)', (s) => hours(s.inScannedAt, s.bag?.manifest?.createdAt)),
  N('Stage TAT', 'tatManifestToDelivery', 'TAT manifest to delivery (hours)', (s) => hours(s.bag?.manifest?.createdAt, s.deliveredAt)),
  N('Stage TAT', 'tatBookingToDelivery', 'TAT booking to delivery (hours)', (s) => hours(s.bookingDate, s.deliveredAt)),
  // MATERIAL
  C('Material', 'materialHs', 'Material HS code', (s) => ((s.materials ?? []) as any[]).map((m) => m.hsCode).filter(Boolean).join('; ')),
  N('Material', 'materialQty', 'Material quantity', (s) => ((s.materials ?? []) as any[]).reduce((t, m) => t + Number(m.quantity || 0), 0)),
  C('Material', 'materialInventoryNo', 'Inventory no.', (s) => ((s.materials ?? []) as any[]).map((m) => m.inventoryNo).filter(Boolean).join('; ')),
  // BLANK COLUMNS (ITD keeps 15 for spacing in exports)
  ...Array.from({ length: 15 }, (_, i) => C('Blank', `blank${i + 1}`, `Blank ${i + 1}`, () => '')),
];

/** Customer / vendor charge columns: one per charge master code ("chg:CODE" / "vchg:CODE"). */
export function chargeColumns(codes: { code: string; name: string }[]): Col[] {
  const amt = (list: unknown, code: string) => ((list ?? []) as { code: string; amount: unknown }[]).filter((c) => c.code?.toUpperCase() === code).reduce((t, c) => t + Number(c.amount ?? 0), 0);
  return codes.flatMap((c) => [
    N('Customer charges', `chg:${c.code}`, `${c.name} (sales)`, (s) => amt(sale(s).charges, c.code)),
    N('Vendor charges', `vchg:${c.code}`, `${c.name} (purchase)`, (s) => amt(purchase(s).charges, c.code), { cost: true }),
  ]);
}

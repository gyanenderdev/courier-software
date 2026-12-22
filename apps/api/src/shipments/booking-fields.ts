import { z } from 'zod';

/**
 * ITD "New Booking" (docket/add) fields that are not columns of their own.
 * Read from the ITD form (field names docket[...], docket_extra[...], field_extra[...]);
 * they are saved in Shipment.bookingExtra under the key given here.
 * [group, key, label, type, options?]. `src:` options are filled by the web form
 * from a list (staff, hubs, vendors) and saved as the picked id.
 */
export type FieldType = 'text' | 'textarea' | 'date' | 'time' | 'number' | 'bool' | 'select';
export type BookingField = readonly [group: string, key: string, label: string, type: FieldType, options?: readonly string[] | string];

export const BOOKING_FIELDS: readonly BookingField[] = [
  // Pickup and dispatch
  ['Pickup & dispatch', 'pickupRequest', 'Pick up request', 'bool'],
  ['Pickup & dispatch', 'pickupRequestApi', 'Pickup request by API', 'bool'],
  ['Pickup & dispatch', 'pickupDate', 'Pickup date', 'date'],
  ['Pickup & dispatch', 'pickupTime', 'Pickup time', 'time'],
  ['Pickup & dispatch', 'pickupBoyId', 'Pickup boy', 'select', 'src:staff'],
  ['Pickup & dispatch', 'dispatchDate', 'Dispatch date', 'date'],
  ['Pickup & dispatch', 'dispatchTime', 'Dispatch time', 'time'],
  ['Pickup & dispatch', 'courierDispatchDate', 'Courier dispatch date', 'date'],
  ['Pickup & dispatch', 'courierDispatchTime', 'Courier dispatch time', 'time'],
  ['Pickup & dispatch', 'destHubId', 'Destination hub', 'select', 'src:hubs'],
  ['Pickup & dispatch', 'coVendorId', 'Co-vendor', 'select', 'src:vendors'],
  ['Pickup & dispatch', 'forwardingParty', 'Forwarding party', 'text'],
  ['Pickup & dispatch', 'blueDartTokenNo', 'Blue Dart token no.', 'text'],
  ['Pickup & dispatch', 'bookingLabelVendor', 'Booking label vendor', 'text'],
  ['Pickup & dispatch', 'signType', 'Signature type', 'select', ['DIRECT', 'INDIRECT', 'ADULT', 'NO_SIGNATURE']],
  // Transport
  ['Transport', 'airline', 'Airline', 'text'],
  ['Transport', 'flightNo', 'Flight no.', 'text'],
  ['Transport', 'flightDate', 'Flight date', 'date'],
  ['Transport', 'vehicleType', 'Vehicle type', 'select', ['BIKE', 'AUTO', 'TEMPO', 'PICKUP', 'TRUCK', 'CONTAINER', 'OTHER']],
  ['Transport', 'vehicleNo', 'Vehicle no.', 'text'],
  ['Transport', 'vehicleName', 'Vehicle name', 'text'],
  ['Transport', 'vehicleVolumeWt', 'Vehicle volume wt', 'number'],
  ['Transport', 'vehicleActualWt', 'Vehicle actual wt', 'number'],
  ['Transport', 'vehicleSealNo', 'Vehicle seal no.', 'text'],
  ['Transport', 'driverMobile', 'Driver mobile', 'text'],
  ['Transport', 'statusLat', 'Status latitude', 'text'],
  ['Transport', 'statusLong', 'Status longitude', 'text'],
  // References
  ['References', 'referenceName', 'Reference name', 'text'],
  ['References', 'instructions', 'Instructions', 'text'],
  ['References', 'billTo', 'Bill to', 'select', ['CUSTOMER', 'SHIPPER', 'CONSIGNEE', 'THIRD_PARTY']],
  ['References', 'deliveryChallanNo', 'Delivery challan no.', 'text'],
  ['References', 'challanNo', 'Challan no.', 'text'],
  ['References', 'commitId', 'Commit ID', 'text'],
  ['References', 'indentNo', 'Indent no.', 'text'],
  ['References', 'department', 'Department', 'text'],
  ['References', 'sampleOrderNo', 'Sample order no.', 'text'],
  ['References', 'lineNo', 'Line no.', 'text'],
  ['References', 'warehousingReceiptNo', 'Warehousing receipt no.', 'text'],
  ['References', 'doReceiptNo', 'DO receipt no.', 'text'],
  ['References', 'deliveryNo', 'Delivery no.', 'text'],
  ['References', 'grNo', 'GR no.', 'text'],
  ['References', 'ediJobNo', 'EDI job no.', 'text'],
  ['References', 'eshipperId', 'eShipper ID', 'text'],
  ['References', 'licenseLocation', 'License location', 'text'],
  ['References', 'awbBank', 'AWB bank details', 'textarea'],
  // Insurance
  ['Insurance', 'insuranceType', 'Insurance type', 'select', ['CARRIER_RISK', 'OWNER_RISK', 'NO_INSURANCE']],
  ['Insurance', 'riskType', 'Risk type', 'select', ['CARRIER', 'OWNER']],
  ['Insurance', 'policyNumber', 'Policy number', 'text'],
  ['Insurance', 'fromInsurance', 'Insurance from', 'text'],
  ['Insurance', 'toInsurance', 'Insurance to', 'text'],
  // Customs
  ['Customs', 'cbeType', 'CBE type', 'select', ['CBE_XII', 'CBE_XIII']],
  ['Customs', 'beSbNo', 'BE / SB no.', 'text'],
  ['Customs', 'beSbDate', 'BE / SB date', 'date'],
  ['Customs', 'igmNo', 'IGM no.', 'text'],
  ['Customs', 'igmDate', 'IGM date', 'date'],
  ['Customs', 'egmNo', 'EGM no.', 'text'],
  ['Customs', 'egmDate', 'EGM date', 'date'],
  ['Customs', 'tpNo', 'TP no.', 'text'],
  ['Customs', 'tpDate', 'TP date', 'date'],
  ['Customs', 'erNo', 'ER no.', 'text'],
  ['Customs', 'ccNo', 'CC no.', 'text'],
  ['Customs', 'clearingAgent', 'Clearing agent', 'text'],
  ['Customs', 'countryOfOrigin', 'Country of origin', 'text'],
  ['Customs', 'assessableValue', 'Assessable value', 'number'],
  ['Customs', 'duty', 'Duty', 'select', ['DDU', 'DDP', 'DAP', 'PREPAID', 'COLLECT']],
  ['Customs', 'fob', 'FOB value', 'number'],
  ['Customs', 'carriage', 'Carriage', 'number'],
  // AWB-level charges (ITD keeps them on the docket, outside sales billing)
  ['AWB charges', 'vat', 'VAT', 'number'],
  ['AWB charges', 'adminCharge', 'Admin charge', 'number'],
  ['AWB charges', 'extraCharge', 'Extra charge', 'number'],
  ['AWB charges', 'totalCharges', 'Total charges', 'number'],
  ['AWB charges', 'freightChargesApi', 'Freight charges (API)', 'number'],
  ['AWB charges', 'docketFreightAmount', 'Docket freight amount', 'number'],
  ['AWB charges', 'docketGrandTotal', 'Docket grand total', 'number'],
  // Weight extras
  ['Weight', 'volumeWtPercent', 'Volume weight %', 'number'],
  ['Weight', 'totalAwb', 'Total AWBs', 'number'],
  ['Weight', 'totalBags', 'Total bags', 'number'],
  // Invoice remarks shown on the sales / purchase invoice lines
  ['Invoice remarks', 'invoiceRemark1', 'Sales invoice remark 1', 'text'],
  ['Invoice remarks', 'invoiceRemark2', 'Sales invoice remark 2', 'text'],
  ['Invoice remarks', 'invoiceRemark3', 'Sales invoice remark 3', 'text'],
  ['Invoice remarks', 'invoiceRemark4', 'Sales invoice remark 4', 'text'],
  ['Invoice remarks', 'purchaseInvoiceNo2', 'Purchase invoice no. 2', 'text'],
  ['Invoice remarks', 'purchaseInvoiceRemark2', 'Purchase remark 2', 'text'],
  ['Invoice remarks', 'purchaseInvoiceNo3', 'Purchase invoice no. 3', 'text'],
  ['Invoice remarks', 'purchaseInvoiceRemark3', 'Purchase remark 3', 'text'],
  ['Invoice remarks', 'purchaseInvoiceNo4', 'Purchase invoice no. 4', 'text'],
  ['Invoice remarks', 'purchaseInvoiceRemark4', 'Purchase remark 4', 'text'],
];

const PAYOR = ['SENDER', 'RECIPIENT', 'THIRD_PARTY'];
const BROKER = (p: string): BookingField[] =>
  ['Name', 'Company', 'Title', 'Phone', 'Email', 'Street', 'City', 'State', 'Pincode', 'Country'].map((x) => [p, `broker${x}`, `Broker ${x.toLowerCase()}`, 'text'] as const);
const DHL: BookingField[] = [
  ['DHL', 'specialService', 'Special service', 'text'],
  ['DHL', 'usingIgst', 'Using IGST', 'bool'],
  ['DHL', 'usingBondUt', 'Using bond / UT', 'bool'],
  ['DHL', 'nonPlt', 'Non-PLT', 'bool'],
  ['DHL', 'totalIgst', 'Total IGST', 'number'],
  ['DHL', 'moreThan50k', 'Value more than 50,000 INR', 'bool'],
  ['DHL', 'stickerPrintFormat', 'Sticker print format', 'select', ['PDF', 'ZPL', 'EPL']],
  ['DHL', 'freightAmt', 'Freight amount', 'number'],
  ['DHL', 'insuranceAmt', 'Insurance amount', 'number'],
  ['DHL', 'registrationNo', 'Registration no.', 'text'],
  ['DHL', 'registrationNoTypeCode', 'Registration type code', 'text'],
  ['DHL', 'registrationNoIssuerCountry', 'Registration issuer country', 'text'],
  ['DHL', 'businessPartyTypeCode', 'Business party type code', 'text'],
  ['DHL', 'apiType', 'API type', 'select', ['EXPRESS', 'LSPS', 'BAY_AREA', 'USA']],
  ['DHL', 'brokerContactId', 'Broker contact ID', 'text'],
  ['DHL', 'serviceType', 'LSPS service type', 'text'],
  ['DHL', 'usaIncoterm', 'USA incoterm', 'text'],
  ['DHL', 'pickupNo', 'Pickup no.', 'text'],
  ['DHL', 'sendShipperRegistration', 'Send shipper registration', 'bool'],
  ['DHL', 'shipperTypeCode', 'Shipper type code', 'text'],
  ['DHL', 'shipperNumber', 'Shipper number', 'text'],
  ['DHL', 'sendReceiverRegistration', 'Send receiver registration', 'bool'],
  ['DHL', 'receiverTypeCode', 'Receiver type code', 'text'],
  ['DHL', 'receiverNumber', 'Receiver number', 'text'],
  ['DHL', 'serviceCode', 'Service code', 'text'],
  ['DHL', 'currency', 'Currency', 'text'],
];
const FEDEX: BookingField[] = [
  ['FedEx', 'csbSelection', 'CSB selection', 'select', ['CSB_IV', 'CSB_V', 'NON_CSB']],
  ['FedEx', 'termsOfInvoice', 'Terms of invoice', 'select', ['DDU', 'DDP', 'DAP', 'FOB', 'CIF', 'CFR', 'EXW']],
  ['FedEx', 'usingBondUt', 'Using bond / UT', 'bool'],
  ['FedEx', 'usingGst', 'Using GST', 'bool'],
  ['FedEx', 'totalIgst', 'Total IGST', 'number'],
  ['FedEx', 'totalInsuredValue', 'Total insured value', 'number'],
  ['FedEx', 'shippingChargePayor', 'Shipping charge payor', 'select', PAYOR],
  ['FedEx', 'accountNo', 'Payor account no.', 'text'],
  ['FedEx', 'dutyChargePayor', 'Duty charge payor', 'select', PAYOR],
  ['FedEx', 'dutyAccountNo', 'Duty account no.', 'text'],
  ['FedEx', 'manufactureCountry', 'Manufacture country', 'text'],
  ['FedEx', 'createPickup', 'Create pickup', 'select', ['NO', 'YES']],
  ['FedEx', 'specialServiceAccessibility', 'Special service accessibility', 'select', ['ACCESSIBLE', 'INACCESSIBLE']],
  ['FedEx', 'specialServiceType', 'Special service type', 'select', ['DANGEROUS_GOODS', 'DRY_ICE', 'BATTERY', 'BROKER_SELECT', 'HOLD_AT_LOCATION', 'SIGNATURE']],
  ['FedEx', 'goodsWt', 'Goods weight', 'number'],
  ['FedEx', 'goodsUnit', 'Goods unit', 'select', ['KG', 'LB']],
  ['FedEx', 'materialType', 'Material type', 'text'],
  ['FedEx', 'regulatoryType', 'Regulatory type', 'text'],
  ['FedEx', 'packageType', 'Package type', 'text'],
  ['FedEx', 'brokerType', 'Broker type', 'text'],
  ['FedEx', 'brokerContactId', 'Broker contact ID', 'text'],
  ...BROKER('FedEx'),
  ['FedEx', 'clearanceBrokerage', 'Clearance brokerage', 'text'],
  ['FedEx', 'locationType', 'Hold location type', 'text'],
  ['FedEx', 'locationContactId', 'Hold location contact ID', 'text'],
  ['FedEx', 'locationName', 'Hold location name', 'text'],
  ['FedEx', 'locationCompany', 'Hold location company', 'text'],
  ['FedEx', 'locationPhone', 'Hold location phone', 'text'],
  ['FedEx', 'locationEmail', 'Hold location email', 'text'],
  ['FedEx', 'locationStreet', 'Hold location street', 'text'],
  ['FedEx', 'locationCity', 'Hold location city', 'text'],
  ['FedEx', 'locationState', 'Hold location state', 'text'],
  ['FedEx', 'locationPincode', 'Hold location pincode', 'text'],
  ['FedEx', 'locationCountry', 'Hold location country', 'text'],
  ['FedEx', 'regCode', 'Regulatory code', 'select', ['CPSC', 'FDA', 'USDA', 'NONE']],
  ['FedEx', 'regProdId', 'Reg. product ID', 'text'],
  ['FedEx', 'regProdIdType', 'Reg. product ID type', 'text'],
  ['FedEx', 'regCountryOfImport', 'Reg. country of import', 'text'],
  ['FedEx', 'regDisclaimCode', 'Reg. disclaim code', 'text'],
  ['FedEx', 'regIntendedUseCode', 'Reg. intended use code', 'text'],
  ['FedEx', 'regMerchantProdId', 'Reg. merchant product ID', 'text'],
  ['FedEx', 'extendedLiability', 'Extended liability', 'select', ['NO', 'YES']],
  ['FedEx', 'declaredValue', 'Liability declared value', 'number'],
  ['FedEx', 'extendedLiabilityCharge', 'Extended liability charge', 'number'],
  ['FedEx', 'liabilityCurrency', 'Liability currency', 'text'],
];
const UPS: BookingField[] = [
  ['UPS', 'specialService', 'Special service', 'text'],
  ['UPS', 'doxShipment', 'DOX shipment', 'bool'],
  ['UPS', 'documentType', 'Paperless document type', 'text'],
];
const simple = (g: string, rows: [string, string, FieldType, (readonly string[])?][]): BookingField[] => rows.map(([k, l, t, o]) => (o ? [g, k, l, t, o] : [g, k, l, t]) as BookingField);

/** Carrier API blocks of the ITD booking form, by carrier. Saved in bookingExtra.carrier[<carrier>]. */
export const CARRIER_FIELDS: Record<string, readonly BookingField[]> = {
  dhl: DHL,
  fedex: FEDEX,
  ups: UPS,
  delhivery: simple('Delhivery', [['paymentMode', 'Payment mode', 'select', ['PREPAID', 'COD', 'TOPAY', 'PICKUP']], ['codAmount', 'COD amount', 'number'], ['rovInsurance', 'ROV insurance', 'select', ['OWNER', 'CARRIER']], ['transportMode', 'Transport mode', 'select', ['SURFACE', 'EXPRESS']], ['dutyAccountNo', 'Intl duty account', 'text']]),
  bluedart: simple('Blue Dart', [['paymentMode', 'Payment mode', 'select', ['PREPAID', 'COD', 'TOPAY']], ['subProductCode', 'Sub product code', 'select', ['P', 'C', 'A', 'B', 'D', 'E']], ['freightAmt', 'Freight amount', 'number'], ['documentId', 'Document ID', 'text'], ['packSize', 'Pack size', 'text']]),
  xpressbees: simple('XpressBees', [['cargoCategory', 'Cargo category', 'text'], ['cargoRisk', 'Cargo risk', 'select', ['OWNER', 'CARRIER']]]),
  atlantic: simple('Atlantic', [['serviceName', 'Atlantic service', 'text'], ['vendorName', 'Atlantic vendor', 'text']]),
  dpex: simple('DPEX', [['fromStationCode', 'From station code', 'text'], ['toStationCode', 'To station code', 'text'], ['fromLocationCode', 'From location code', 'text'], ['toLocationCode', 'To location code', 'text']]),
  aramex: simple('Aramex', [['productCode', 'Product code', 'text'], ['supplyOfExport', 'Supply of export', 'text'], ['receiverTypeCode', 'Receiver type code', 'text'], ['usingBondUt', 'Using bond / UT', 'bool'], ['incoterm', 'Incoterm', 'text'], ['freightAmt', 'Freight amount', 'number'], ['insuranceAmt', 'Insurance amount', 'number']]),
  ekart: simple('Ekart', [['paymentMode', 'Payment mode', 'select', ['PREPAID', 'COD']], ['specialServiceType', 'Special service type', 'text'], ['specialService', 'Special service', 'text'], ['codAmount', 'COD amount', 'number']]),
  movin: simple('Movin', [['specialServiceType', 'Special service type', 'text'], ['pickupRequestNo', 'Pickup request no.', 'text']]),
  gati: simple('GATI', [['productCode', 'Product code', 'text']]),
  dsv: simple('DSV', [['totalInsuredValue', 'Total insured value', 'number'], ['insuranceAmt', 'Insurance amount', 'number'], ['collectFromDate', 'Collect from date', 'date']]),
  tforce: simple('TForce Freight', [['dutyPayor', 'Duty payor', 'select', PAYOR], ['productCode', 'Product code', 'text']]),
  skynet: simple('Skynet', [['consignorIec', 'Consignor IEC', 'text'], ['consignorGst', 'Consignor GST', 'text'], ['shipperPan', 'Shipper PAN', 'text']]),
  emirates: simple('Emirates Express', [['specialHandlingType', 'Special handling type', 'text']]),
  xpression: simple('Xpression', [
    ['businessType', 'Business type', 'text'], ['csbSelection', 'CSB selection', 'select', ['CSB_IV', 'CSB_V', 'NON_CSB']], ['usingIgst', 'Using IGST', 'bool'], ['usingBondUt', 'Using bond / UT', 'bool'],
    ['totalIgst', 'Total IGST', 'number'], ['igstPay', 'IGST pay', 'number'], ['adCode', 'AD code', 'text'], ['bankAccount', 'Bank account', 'text'], ['bankIfsc', 'Bank IFSC', 'text'], ['lutNumber', 'LUT number', 'text'],
    ['isEcommerce', 'E-commerce', 'bool'], ['isScheme', 'Under scheme', 'bool'], ['rovInsurance', 'ROV insurance', 'bool'], ['totalInsuredValue', 'Total insured value', 'number'],
    ['shippingChargePayor', 'Shipping charge payor', 'select', PAYOR], ['dutyChargePayor', 'Duty charge payor', 'select', PAYOR], ['dutyAccountNo', 'Duty account no.', 'text'],
    ['sendBuyer', 'Send buyer details', 'bool'], ['buyerName', 'Buyer name', 'text'], ['buyerPerson', 'Buyer contact person', 'text'], ['buyerAddress1', 'Buyer address 1', 'text'], ['buyerAddress2', 'Buyer address 2', 'text'],
    ['buyerCity', 'Buyer city', 'text'], ['buyerState', 'Buyer state', 'text'], ['buyerPincode', 'Buyer pincode', 'text'], ['buyerCountry', 'Buyer country', 'text'], ['buyerPhone', 'Buyer phone', 'text'], ['buyerEmail', 'Buyer email', 'text'], ['buyerIec', 'Buyer IEC', 'text'],
  ]),
  insurance: simple('Insurance (any carrier)', [['totalInsuredValue', 'Total insured value', 'number'], ['insuranceAmt', 'Insurance amount', 'number']]),
};

/** Zod type of one catalog field. Selects must use one of their options (src: lists are ids). */
function fieldSchema(f: BookingField): z.ZodTypeAny {
  const [, , label, type, options] = f;
  switch (type) {
    case 'bool':
      return z.preprocess((v) => (v === 'on' || v === 'true' ? true : v === 'false' ? false : v), z.boolean());
    case 'number':
      return z.coerce.number().min(0, `${label} cannot be negative`).max(1_000_000_000);
    case 'date':
      return z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, `${label}: use YYYY-MM-DD`);
    case 'time':
      return z.string().trim().regex(/^\d{2}:\d{2}(:\d{2})?$/, `${label}: use HH:MM`);
    case 'textarea':
      return z.string().trim().max(1000);
    case 'select':
      return Array.isArray(options) ? z.enum(options as [string, ...string[]], { message: `${label}: pick one of ${(options as string[]).join(', ')}` }) : z.string().trim().max(60);
    default:
      return z.string().trim().max(200);
  }
}
/** Empty strings and nulls in a catalog object mean "not filled". */
const dropEmpty = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '' && x !== null && x !== undefined)) : v);
export const objectOf = (fields: readonly BookingField[]) => z.preprocess(dropEmpty, z.object(Object.fromEntries(fields.map((f) => [f[1], fieldSchema(f).optional()]))).strict());

export const BookingFieldsShape = Object.fromEntries(BOOKING_FIELDS.map((f) => [f[1], fieldSchema(f).optional()]));

/** bookingExtra.carrier: { fedex: {...}, dhl: {...} } — only known carriers and their fields. */
export const CarrierFieldsSchema = z
  .record(z.string(), z.unknown())
  .superRefine((v, ctx) => {
    for (const k of Object.keys(v)) if (!CARRIER_FIELDS[k]) ctx.addIssue({ code: 'custom', message: `Unknown carrier block ${k}`, path: [k] });
  })
  .transform((v, ctx) => {
    const out: Record<string, Record<string, unknown>> = {};
    for (const [k, block] of Object.entries(v)) {
      const r = objectOf(CARRIER_FIELDS[k]).safeParse(block);
      if (!r.success) {
        for (const i of r.error.issues) ctx.addIssue({ code: 'custom', message: `${k}: ${i.message}`, path: [k, ...i.path.map(String)] });
        continue;
      }
      if (Object.keys(r.data as object).length) out[k] = r.data as Record<string, unknown>;
    }
    return out;
  });

/** What the web form needs to draw the ITD booking sections. */
export function bookingFieldCatalog() {
  const shape = (list: readonly BookingField[]) => list.map(([group, key, label, type, options]) => ({ group, key, label, type, options: options ?? null }));
  return { fields: shape(BOOKING_FIELDS), carriers: Object.fromEntries(Object.entries(CARRIER_FIELDS).map(([k, v]) => [k, { label: v[0]?.[0] ?? k, fields: shape(v) }])) };
}

/** Booking form sections that are not catalog groups (they can be hidden too). */
export const FIXED_SECTIONS = ['Other details', 'Shipper / consignee more details', 'Pickup address', 'Billing address', 'CSB V', 'Carrier API details', 'Shipment invoice'] as const;
/** All section names a company can show or hide on the booking form. */
export function bookingSections(): string[] {
  return [...new Set([...BOOKING_FIELDS.map(([g]) => g), ...FIXED_SECTIONS])];
}


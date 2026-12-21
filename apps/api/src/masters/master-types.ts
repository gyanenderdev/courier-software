/**
 * Simple masters: the many small ITD "Master" screens that are a code, a name, a status
 * and a few extra fields. They all live in one table (MasterRecord) and one screen; this
 * file is the single list of which masters exist and which fields each one has.
 * The web screen reads this list from GET /masters/types, so adding a master here adds it
 * to the screen too.
 */
export type FieldKind =
  | 'text' | 'textarea' | 'number' | 'bool' | 'date' | 'select' | 'ref' | 'email'
  // links to the main tables (stored as id; CSV uses the code)
  | 'hub' | 'customer' | 'service' | 'vendor' | 'zone' | 'charge'
  // comma separated codes (countries, pincodes ...), stored as a list
  | 'list';

/** Field kinds that point to another record. */
export const LINK_KINDS = ['ref', 'hub', 'customer', 'service', 'vendor', 'zone', 'charge'] as const;

export interface MasterField {
  key: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  /** For select. */
  options?: string[];
  /** For ref: the master type this field points to. */
  ref?: string;
  /** Show this field as a column in the list. */
  list?: boolean;
  /** Short help shown under the input. */
  hint?: string;
  /** Format rule from common/validators (set automatically from the key below). */
  format?: string;
}

export interface MasterType {
  type: string;
  label: string;
  group: string;
  /** Code column: required (default), optional, or not used at all. */
  code?: 'required' | 'optional' | 'none';
  codeLabel?: string;
  nameLabel?: string;
  fields: MasterField[];
  /** One line on what the master is for (shown on the screen). */
  hint?: string;
}

const t = (key: string, label: string, extra: Partial<MasterField> = {}): MasterField => ({ key, label, kind: 'text', ...extra });
const num = (key: string, label: string, extra: Partial<MasterField> = {}): MasterField => ({ key, label, kind: 'number', ...extra });
const yes = (key: string, label: string, extra: Partial<MasterField> = {}): MasterField => ({ key, label, kind: 'bool', ...extra });
const date = (key: string, label: string, extra: Partial<MasterField> = {}): MasterField => ({ key, label, kind: 'date', ...extra });
const ref = (key: string, label: string, to: string, extra: Partial<MasterField> = {}): MasterField => ({ key, label, kind: 'ref', ref: to, list: true, ...extra });
const link = (kind: FieldKind) => (key: string, label: string, extra: Partial<MasterField> = {}): MasterField => ({ key, label, kind, list: true, ...extra });
const hub = link('hub');
const customer = link('customer');
const service = link('service');
const vendor = link('vendor');
const zone = link('zone');
const listOf = (key: string, label: string, extra: Partial<MasterField> = {}): MasterField => ({ key, label, kind: 'list', ...extra });
const email = (key: string, label: string, extra: Partial<MasterField> = {}): MasterField => ({ key, label, kind: 'email', ...extra });
const contact = [email('email', 'Email', { list: true }), t('phone', 'Contact no.', { list: true }), { key: 'address', label: 'Address', kind: 'textarea' } as MasterField];

export const MASTER_TYPES: MasterType[] = [
  // Shipment basics
  {
    type: 'product', label: 'Product', group: 'Shipment', hint: 'What is being sent (Document, Non-document, Sample...).',
    fields: [
      { key: 'format', label: 'Product format', kind: 'select', options: ['DOX', 'NDOX'], required: true, list: true },
      yes('hideInPortal', 'Hide in portal'), yes('csbV', 'Is CSB V shipment?'), yes('commercial', 'Is commercial?'), yes('usLocalOnly', 'Only for US local customers'),
    ],
  },
  { type: 'mode', label: 'Mode', group: 'Shipment', hint: 'Air, Surface, Train, Ocean...', fields: [t('logoUrl', 'Mode logo URL')] },
  { type: 'dispatch-type', label: 'Dispatch type', group: 'Shipment', fields: [] },
  {
    type: 'incoterm', label: 'Incoterm', group: 'Shipment',
    fields: [num('srNo', 'Sr no', { list: true }), yes('hideInPortal', 'Hide in portal')],
  },
  { type: 'insurance-by', label: 'Insurance by', group: 'Shipment', fields: [] },
  {
    type: 'awb-status', label: 'AWB status', group: 'Shipment', hint: 'Extra statuses for AWBs and whether such AWBs are billed.',
    fields: [{ key: 'billing', label: 'In invoice', kind: 'select', options: ['ADD_IN_INVOICE', 'DONT_ADD_IN_INVOICE', 'DONT_CALCULATE_CHARGE'], required: true, list: true }],
  },
  {
    type: 'awb-state', label: 'AWB state', group: 'Shipment', nameLabel: 'State name', hint: 'Tracking states that staff can put on an AWB.',
    fields: [t('eventLocation', 'Event location', { list: true }), t('eventDescription', 'Event description', { list: true })],
  },
  { type: 'event-code', label: 'Event code', group: 'Shipment', nameLabel: 'Event description', fields: [] },
  {
    type: 'inventory', label: 'Inventory', group: 'Shipment', codeLabel: 'Inventory no.', nameLabel: 'Item name',
    hint: 'Customer stock picked in the booking Material grid; booking takes the quantity out, cancel puts it back.',
    fields: [
      customer('customer', 'Customer'), t('hsCode', 'HS code', { list: true }), num('availableQty', 'Available qty', { list: true }), t('unit', 'Unit'),
      num('unitRate', 'Unit rate', { list: true }), { key: 'gstType', label: 'GST type', kind: 'select', options: ['NONE', 'IGST', 'CGST_SGST'] }, num('taxPercent', 'Tax %'),
    ],
  },
  {
    type: 'free-form-item', label: 'Free form item', group: 'Shipment', hint: 'Items for the commercial invoice (with HS code).',
    fields: [t('hsCode', 'HS code', { list: true }), t('htc', 'HTC'), { key: 'description', label: 'Description', kind: 'textarea' }],
  },
  {
    type: 'free-form-note', label: 'Free form note', group: 'Shipment', code: 'none', nameLabel: 'Note',
    fields: [num('srNo', 'Sr no', { list: true }), t('comment', 'Comment'), num('maxShipmentValue', 'Max shipment value', { list: true })],
  },

  // Carriers and movement
  { type: 'forwarder', label: 'Forwarder', group: 'Carriers', fields: contact },
  { type: 'vendor-type', label: 'Vendor type', group: 'Carriers', fields: [] },
  { type: 'iata', label: 'IATA agent', group: 'Carriers', fields: contact },
  {
    type: 'flight', label: 'Flight', group: 'Carriers',
    fields: [
      t('number', 'Flight number', { required: true, list: true }), t('connectingNumber', 'Connecting flight number'),
      num('valuationChargePct', 'Valuation charge %'), t('carrierCode', 'Carrier code', { list: true }), t('carrier', 'Carrier', { list: true }),
    ],
  },
  { type: 'manifest-charge', label: 'Manifest charge', group: 'Carriers', code: 'optional', fields: [yes('manual', 'Is manual', { list: true }), yes('default', 'Is default', { list: true })] },
  { type: 'clearing-agent', label: 'Clearing agent', group: 'Carriers', fields: [] },
  {
    type: 'edi-bag', label: 'EDI bag no.', group: 'Carriers', codeLabel: 'Master EDI bag no.', code: 'required', nameLabel: 'Bag no. range',
    fields: [ref('license', 'License', 'license'), t('remark', 'Remark')],
  },
  {
    type: 'vehicle', label: 'Vehicle', group: 'Carriers', code: 'none',
    fields: [
      t('vehicleNumber', 'Vehicle number', { required: true, list: true }), t('vehicleType', 'Vehicle type', { list: true }),
      num('volumeCapacity', 'Volume weight capacity (kg)'), num('actualCapacity', 'Actual weight capacity (kg)'), ref('mode', 'Mode', 'mode'),
    ],
  },

  // Places
  {
    type: 'country', label: 'Country', group: 'Places', codeLabel: 'ISO code',
    fields: [t('dialCode', 'Dial code', { list: true }), t('currencyCode', 'Currency code', { list: true }), t('currencySymbol', 'Currency symbol'), t('currencyName', 'Currency name'), t('fractionalUnit', 'Fractional unit')],
  },
  {
    type: 'state', label: 'State', group: 'Places',
    fields: [
      ref('country', 'Country', 'country', { required: true }), t('gstStateCode', 'GST state code', { list: true }), t('portCode', 'Port code'),
      num('ewayMaxAmount', 'E-way bill max amount'), num('intrastateMax', 'Intrastate max amount'), num('interstateMax', 'Interstate max amount'),
      t('skynetState', 'Skynet state'), listOf('zones', 'Zones (codes)'),
    ],
  },
  { type: 'district', label: 'District', group: 'Places', fields: [ref('state', 'State', 'state', { required: true })] },
  { type: 'city', label: 'City', group: 'Places', fields: [ref('district', 'District', 'district')] },
  { type: 'route', label: 'Route', group: 'Places', hint: 'Pickup / delivery routes, used on pickup sheets.', fields: [{ key: 'hub', label: 'Hub', kind: 'hub', list: true }] },
  { type: 'tat-holiday', label: 'TAT holiday', group: 'Places', code: 'none', nameLabel: 'Holiday name', hint: 'Days skipped when counting delivery TAT.', fields: [date('date', 'Holiday date', { required: true, list: true })] },

  // Money
  { type: 'currency', label: 'Currency', group: 'Money', fields: [t('fractionalUnit', 'Fractional unit', { list: true }), num('srNo', 'Sr no')] },
  {
    type: 'service-type', label: 'Service type', group: 'Money', hint: 'Invoice heads with their tax.',
    fields: [t('invoiceHead', 'Invoice head', { list: true }), num('gstPct', 'GST %', { list: true }), num('vatPct', 'VAT %'), t('sac', 'SAC', { list: true })],
  },
  { type: 'awb-less-item', label: 'AWB-less invoice item', group: 'Money', code: 'none', fields: [t('sac', 'SAC', { list: true })] },
  { type: 'free-form-invoice-type', label: 'Free form invoice type', group: 'Money', code: 'none', fields: [num('srNo', 'Sr no', { list: true })] },
  {
    type: 'note-reason', label: 'Credit/debit note reason', group: 'Money', hint: 'Reasons picked on credit and debit notes.',
    fields: [t('sac', 'SAC', { list: true }), yes('fetchGrandTotal', 'Fetch grand total of AWB'), yes('claim', 'Is claim', { list: true }), yes('weightDifference', 'Weight difference')],
  },
  { type: 'expense-type', label: 'Expense type', group: 'Money', fields: [] },
  { type: 'expense-sub-type', label: 'Expense sub type', group: 'Money', fields: [ref('expenseType', 'Expense type', 'expense-type', { required: true })] },
  { type: 'voucher-by', label: 'Voucher submitted by', group: 'Money', code: 'none', fields: [] },

  // Company / license
  {
    type: 'license', label: 'License', group: 'Company',
    fields: [
      ...contact.slice(0, 2), t('address1', 'Address line 1'), t('address2', 'Address line 2'), t('city', 'City', { list: true }), t('state', 'State'),
      t('country', 'Country'), t('pincode', 'Pincode'), t('website', 'Website'), t('courierRegNo', 'Courier registration number', { list: true }),
      t('authorizedCourier', 'Name of authorized courier'), t('logoUrl', 'Logo link'), t('fileUrl', 'License file link'),
    ],
  },
  { type: 'license-location', label: 'License location', group: 'Company', fields: [ref('license', 'License', 'license', { required: true })] },
  { type: 'department', label: 'Department', group: 'Company', fields: [] },
  { type: 'rate-attachment', label: 'Rate attachment', group: 'Company', fields: [t('link', 'Attachment link')] },

  // CRM / portal
  { type: 'ticket-type', label: 'Ticket type', group: 'CRM', fields: [t('userRole', 'Handled by role', { list: true })] },
  {
    type: 'ticket-sub-type', label: 'Ticket sub type', group: 'CRM',
    fields: [ref('ticketType', 'Ticket type', 'ticket-type', { required: true }), yes('needsReference', 'Invoice or AWB number required', { list: true })],
  },
  { type: 'inquiry-status', label: 'Inquiry status', group: 'CRM', fields: [] },
  {
    type: 'offer', label: 'Offer', group: 'CRM', code: 'none', nameLabel: 'Title',
    fields: [t('subject', 'Subject', { list: true }), date('from', 'From date', { list: true }), date('till', 'Till date', { list: true })],
  },
  {
    type: 'popup', label: 'Portal popup', group: 'CRM', code: 'none', nameLabel: 'Title', hint: 'Announcement shown to customers on the portal.',
    fields: [
      { key: 'description', label: 'Description', kind: 'textarea', required: true }, t('buttonText', 'Button text'),
      date('from', 'From date', { required: true, list: true }), date('till', 'Till date', { required: true, list: true }),
      { key: 'target', label: 'Show to', kind: 'select', options: ['ALL', 'SINGLE', 'MULTIPLE', 'NONE'], required: true, list: true },
      listOf('customers', 'Customer codes (single / multiple)'), hub('hub', 'Hub', { list: false }), t('contractHead', 'Contract head'), t('company', 'Company'),
    ],
  },
  {
    type: 'dashboard-slider', label: 'Dashboard slider', group: 'CRM', code: 'none', nameLabel: 'Title',
    fields: [t('imageUrl', 'Image link'), date('from', 'From date', { list: true }), date('till', 'Till date', { list: true })],
  },
  // Rules (ITD Master: Location, Pickup address, Project, TAT, Vendor / Service mapping, Rate modifier)
  {
    type: 'location', label: 'Location', group: 'Rules', hint: 'Booking locations with their hubs and zone.',
    fields: [
      t('locationType', 'Location type', { list: true }), ref('city', 'City', 'city'), t('franchise', 'Franchise'), t('branch', 'Branch'),
      hub('districtHub', 'District hub'), hub('routingHub', 'Routing hub', { list: false }), hub('zonalHub', 'Zonal hub', { list: false }),
      zone('zone', 'Zone'), t('iso3', 'ISO3 code'), t('intlCode', 'International express location code'), num('latitude', 'Latitude'), num('longitude', 'Longitude'),
      hub('masterDistrictHub', 'Master district hub', { list: false }), hub('stateCapitalHub', 'State capital hub', { list: false }), t('spicejetHub', 'SpiceJet hub'),
      t('m5cCode', 'M5C destination code'), t('smcDhlCode', 'SMC DHL destination code'), t('dillikingCode', 'Dilliking destination code'), t('fastrackId', 'Fastrack ID'),
    ],
  },
  {
    type: 'pickup-address', label: 'Pickup address', group: 'Rules', nameLabel: 'Company name',
    fields: [
      t('person', 'Person name', { list: true }), t('phone', 'Contact', { list: true }), email('email', 'Email'), t('pincode', 'Pincode', { list: true }),
      { key: 'gstinType', label: 'GSTIN type', kind: 'select', options: ['GSTIN', 'UNREGISTERED', 'OTHER'] }, t('gstin', 'GSTIN no.'),
      t('address1', 'Address line 1', { required: true }), t('address2', 'Address line 2'), t('address3', 'Address line 3'),
      t('city', 'City', { list: true }), t('state', 'State'), t('country', 'Country'),
    ],
  },
  {
    type: 'project', label: 'Project', group: 'Rules', hint: 'Customer projects; the booking form can carry the project code.',
    fields: [customer('customer', 'Customer', { required: true }), t('reportHead', 'Report head'), email('email', 'Email'), t('ccEmail', 'CC email'), t('poNo', 'PO no.', { list: true }), yes('sendAllocationSheet', 'Send allocation sheet'), t('documentUrl', 'Document link')],
  },
  {
    type: 'tat', label: 'TAT', group: 'Rules', code: 'none', nameLabel: 'Remarks',
    hint: 'Delivery days. The most specific rule that matches an AWB sets its expected delivery date (TAT holidays are skipped).',
    fields: [
      num('days', 'TAT (days)', { required: true, list: true }), date('from', 'Effective from', { required: true, list: true }), date('till', 'Effective till'),
      customer('customer', 'Customer'), service('service', 'Service'), vendor('vendor', 'Vendor', { list: false }), ref('product', 'Product', 'product', { list: false }),
      hub('originHub', 'Origin hub', { list: false }), hub('destHub', 'Destination hub', { list: false }), zone('destZone', 'Destination zone'), listOf('destCountries', 'Destination countries (codes)', { list: true }),
      listOf('destPincodes', 'Destination pincodes'), zone('originZone', 'Origin zone', { list: false }), listOf('originStates', 'Origin states'), listOf('originCities', 'Origin cities'), listOf('originPincodes', 'Origin pincodes'),
      listOf('destStates', 'Destination states'), listOf('destCities', 'Destination cities'),
      { key: 'tatType', label: 'TAT type', kind: 'select', options: ['CALENDAR_DAYS', 'WORKING_DAYS'] },
      yes('originOda', 'Is origin ODA'), yes('destOda', 'Is destination ODA'),
    ],
  },
  {
    type: 'service-mapping', label: 'Service mapping', group: 'Rules', code: 'none', nameLabel: 'Remarks',
    hint: 'Which customers may book a service. When a service has mappings, a booking must match one of them.',
    fields: [
      service('service', 'Service', { required: true }), date('from', 'From date', { required: true, list: true }), date('till', 'Till date', { list: true }),
      customer('customer', 'Customer'), t('customerType', 'Customer type'), hub('originHub', 'Origin hub', { list: false }), hub('destHub', 'Destination hub', { list: false }), ref('product', 'Product', 'product', { list: false }),
      zone('destZone', 'Destination zone'), listOf('destCountries', 'Destination countries (codes)', { list: true }), zone('originZone', 'Origin zone', { list: false }), listOf('originStates', 'Origin states'), listOf('originCities', 'Origin cities'), listOf('originPincodes', 'Origin pincodes'),
      listOf('destPincodes', 'Destination pincodes'), listOf('destStates', 'Destination states'), listOf('destCities', 'Destination cities'),
      num('minPieces', 'Min pieces'), num('maxPieces', 'Max pieces'), num('minWeight', 'Min weight (kg)'), num('maxWeight', 'Max weight (kg)'), t('groupCode', 'Group code'),
    ],
  },
  {
    type: 'vendor-mapping', label: 'Vendor mapping', group: 'Rules', code: 'none', nameLabel: 'Remarks',
    hint: 'Which vendor a service goes through for a route, weight and piece count (shown as the suggested vendor on booking).',
    fields: [
      service('service', 'Service', { required: true }), vendor('vendor', 'Vendor', { required: true }), date('from', 'From date', { required: true, list: true }), date('till', 'Till date'),
      hub('originHub', 'Origin hub', { list: false }), hub('destHub', 'Destination hub', { list: false }), zone('destZone', 'Destination zone'), listOf('destCountries', 'Destination countries (codes)', { list: true }), zone('originZone', 'Origin zone', { list: false }), listOf('originStates', 'Origin states'), listOf('originCities', 'Origin cities'), listOf('originPincodes', 'Origin pincodes'),
      listOf('destPincodes', 'Destination pincodes'), listOf('destStates', 'Destination states'), listOf('destCities', 'Destination cities'),
      num('minPieces', 'Min pieces'), num('maxPieces', 'Max pieces'), num('minWeight', 'Min weight (kg)'), num('maxWeight', 'Max weight (kg)'), t('groupCode', 'Group code'),
    ],
  },
  {
    type: 'rate-modifier', label: 'Rate modifier', group: 'Rules', code: 'none', nameLabel: 'Remarks',
    hint: 'Extra charge rules added on top of the contract rate when an AWB matches (rate modifier).',
    fields: [
      { key: 'charge', label: 'Charge', kind: 'charge', required: true, list: true },
      { key: 'billingType', label: 'Billing type', kind: 'select', options: ['SALES', 'PURCHASE'], required: true, list: true },
      date('from', 'Effective from', { required: true, list: true }), date('till', 'Effective to'),
      num('fixedAmount', 'Fixed amount'), { key: 'ratePer', label: 'Fixed amount per', kind: 'select', options: ['AWB', 'PCS', 'KG', 'HALF_KG'] },
      num('pctFreight', '% on freight'), num('pctFreightFsc', '% on freight + FSC'), num('pctValue', '% on shipment value'), num('minAmount', 'Min amount'),
      customer('customer', 'Customer'), service('service', 'Service'), vendor('vendor', 'Vendor', { list: false }), ref('product', 'Product', 'product', { list: false }),
      hub('originHub', 'Origin hub', { list: false }), hub('destHub', 'Destination hub', { list: false }), zone('destZone', 'Destination zone', { list: false }), listOf('destCountries', 'Destination countries (codes)'),
      listOf('destPincodes', 'Destination pincodes'), zone('originZone', 'Origin zone', { list: false }), listOf('originStates', 'Origin states'), listOf('originCities', 'Origin cities'), listOf('originPincodes', 'Origin pincodes'),
      listOf('destStates', 'Destination states'), listOf('destCities', 'Destination cities'), listOf('contents', 'Docket content words'),
      listOf('originCountries', 'Origin countries (codes)'),
      { key: 'paymentMethod', label: 'Payment method', kind: 'select', options: ['CREDIT', 'CASH', 'TOPAY', 'WALLET'] },
      ref('insuranceType', 'Insurance type', 'insurance-by', { list: false }), ref('dispatchType', 'Dispatch type', 'dispatch-type', { list: false }),
      ref('incoterm', 'Incoterm', 'incoterm', { list: false }), t('flightNumber', 'Flight number'),
      t('slabRate', 'Slab-wise rate per kg', { hint: 'chargeable wt slab : rate, e.g. 0-10:50, 10-25:45, 25-:40' }),
      num('perPcDimension', 'Per-PC dimension (cm)', { hint: 'fixed amount for every box with a side longer than this' }),
      num('minVolumetric', 'Min volumetric wt'), num('maxVolumetric', 'Max volumetric wt'),
      num('minBoxVolumetric', 'Min per-box volumetric wt'), num('maxBoxVolumetric', 'Max per-box volumetric wt'),
      num('minBoxChargeable', 'Min per-box chargeable wt'), num('maxBoxChargeable', 'Max per-box chargeable wt'),
      num('minGirth', 'Min girth (cm)'), num('maxGirth', 'Max girth (cm)'), num('minSecondSide', 'Girth 2nd side min (cm)'), num('maxSecondSide', 'Girth 2nd side max (cm)'),
      num('highValueAmount', 'High value: applies above shipment value'),
      yes('dryIce', 'Is dry ice'), yes('csbIV', 'Is CSB IV'), yes('csbV', 'Is CSB V'), yes('originOda', 'Only origin ODA'),
      num('minChargeable', 'Min chargeable wt'), num('maxChargeable', 'Max chargeable wt'), num('minActual', 'Min actual wt'), num('maxActual', 'Max actual wt'),
      num('minPieces', 'Min boxes'), num('maxPieces', 'Max boxes'), num('minBoxWeight', 'Min per-box weight'), num('maxBoxWeight', 'Max per-box weight'),
      num('minDimension', 'Min dimension (cm)'), num('maxDimension', 'Max dimension (cm)'), num('minValue', 'Min shipment value'), num('maxValue', 'Max shipment value'),
      yes('destOda', 'Only destination ODA'), yes('commercial', 'Only commercial'),
    ],
  },
];

/** Fields that always follow a format rule, by key. Country lists must hold ISO codes. */
const FORMAT_BY_KEY: Record<string, string> = {
  phone: 'phone', mobile: 'phone', gstin: 'gstin', gstNo: 'gstin', pan: 'pan', ifsc: 'ifsc', bankIfsc: 'ifsc', iec: 'iec', hsCode: 'hsCode', pincode: 'pincodeAny',
  country: 'country', gstStateCode: 'stateCode', destCountries: 'country', originCountries: 'country', countries: 'country',
};
for (const m of MASTER_TYPES) for (const f of m.fields) if (!f.format && FORMAT_BY_KEY[f.key] && (f.kind === 'text' || f.kind === 'list')) f.format = FORMAT_BY_KEY[f.key];
// The country master's own code must be an ISO code too
export const CODE_FORMAT: Record<string, string> = { country: 'country' };

export const masterType = (type: string) => MASTER_TYPES.find((m) => m.type === type);

/** Master types whose records point to `type` (used to block deleting a record still in use). */
export const dependentsOf = (type: string) =>
  MASTER_TYPES.flatMap((m) => m.fields.filter((f) => f.kind === 'ref' && f.ref === type).map((f) => ({ type: m.type, key: f.key })));

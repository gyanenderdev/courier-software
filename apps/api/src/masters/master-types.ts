/**
 * Simple masters: the many small ITD "Master" screens that are a code, a name, a status
 * and a few extra fields. They all live in one table (MasterRecord) and one screen; this
 * file is the single list of which masters exist and which fields each one has.
 * The web screen reads this list from GET /masters/types, so adding a master here adds it
 * to the screen too.
 */
export type FieldKind = 'text' | 'textarea' | 'number' | 'bool' | 'date' | 'select' | 'ref' | 'hub' | 'email';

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
  { type: 'mode', label: 'Mode', group: 'Shipment', hint: 'Air, Surface, Train, Ocean...', fields: [] },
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
    type: 'note-reason', label: 'Credit/debit note reason', group: 'Money', hint: 'ITD "Description" master.',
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
      t('authorizedCourier', 'Name of authorized courier'),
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
      { key: 'target', label: 'Show to', kind: 'select', options: ['ALL', 'NONE'], required: true, list: true },
    ],
  },
  {
    type: 'dashboard-slider', label: 'Dashboard slider', group: 'CRM', code: 'none', nameLabel: 'Title',
    fields: [t('imageUrl', 'Image link'), date('from', 'From date', { list: true }), date('till', 'Till date', { list: true })],
  },
];

export const masterType = (type: string) => MASTER_TYPES.find((m) => m.type === type);

/** Master types whose records point to `type` (used to block deleting a record still in use). */
export const dependentsOf = (type: string) =>
  MASTER_TYPES.flatMap((m) => m.fields.filter((f) => f.kind === 'ref' && f.ref === type).map((f) => ({ type: m.type, key: f.key })));

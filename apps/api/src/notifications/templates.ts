/** Alert events, who can get them, and the starting texts. Staff edit the texts later. */

export type Channel = 'EMAIL' | 'SMS' | 'WHATSAPP';
export type Recipient = 'CUSTOMER' | 'CONSIGNEE' | 'SHIPPER';

export const EVENTS = {
  AWB_BOOKED: { label: 'AWB booked', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  AWB_DOCUMENTS: { label: 'AWB PDF / booking documents', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  LABEL_CREATED: { label: 'Carrier label created', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  LABEL_PRINTED: { label: 'Label printed', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  LABEL_REPRINTED: { label: 'Label printed again', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  PICKUP_REQUESTED: { label: 'Pickup request created', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  PICKUP_ASSIGNED: { label: 'Pickup put on a pickup sheet', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  PICKUP_DONE: { label: 'Pickup done', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  PICKUP_CANCELLED: { label: 'Pickup cancelled', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  PICKED_UP: { label: 'AWB picked up', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  IN_SCANNED: { label: 'In-scanned at hub', recipients: ['CUSTOMER'] },
  IN_TRANSIT: { label: 'In transit (first update)', recipients: ['CUSTOMER', 'CONSIGNEE'] },
  TRACKING_UPDATE: { label: 'Every tracking update', recipients: ['CUSTOMER'] },
  OUT_FOR_DELIVERY: { label: 'Out for delivery', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  DELIVERY_OTP: { label: 'Delivery OTP', recipients: ['CUSTOMER', 'CONSIGNEE'] },
  DELIVERED: { label: 'Delivered', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  EXCEPTION: { label: 'On hold / return (RTO)', recipients: ['CUSTOMER', 'SHIPPER'] },
  AWB_VOID: { label: 'AWB cancelled (void)', recipients: ['CUSTOMER'] },
  WEIGHT_CHANGED: { label: 'Weight changed', recipients: ['CUSTOMER'] },
  FORWARDING_NO_CHANGED: { label: 'Forwarding no. changed', recipients: ['CUSTOMER', 'SHIPPER'] },
  EXTRA_CHARGES: { label: 'Extra charges added', recipients: ['CUSTOMER'] },
  AWB_COMMENT: { label: 'Comment on AWB', recipients: ['CUSTOMER'] },
  PAYMENT_LINK: { label: 'Payment link', recipients: ['CUSTOMER', 'CONSIGNEE'] },
  BALANCE_DUE: { label: 'Balance amount to pay', recipients: ['SHIPPER'] },
  KYC_PENDING: { label: 'KYC not updated', recipients: ['CUSTOMER', 'CONSIGNEE'] },
  DAILY_BOOKINGS: { label: 'Daily booking report', recipients: ['CUSTOMER'] },
  DAILY_WEIGHT_CHANGES: { label: 'Daily weight change report', recipients: ['CUSTOMER'] },
  DAILY_INSCAN: { label: "Yesterday's in-scan report", recipients: ['CUSTOMER'] },
  INVENTORY: { label: 'Inventory report (AWBs at hub)', recipients: ['CUSTOMER'] },
  MIS_REPORT: { label: 'Auto MIS report', recipients: ['CUSTOMER'] },
  INVOICE_RAISED: { label: 'Invoice raised', recipients: ['CUSTOMER'] },
  CREDIT_NOTE: { label: 'Credit / debit note', recipients: ['CUSTOMER'] },
  PAYMENT_RECEIVED: { label: 'Payment received', recipients: ['CUSTOMER'] },
  CREDIT_LIMIT: { label: 'Credit limit crossed', recipients: ['CUSTOMER'] },
  AGING_DUE: { label: 'Unpaid invoices past the ageing limit', recipients: ['CUSTOMER'] },
  ACCOUNT_ACTIVATED: { label: 'Portal account activated', recipients: ['CUSTOMER'] },
  TICKET_OPENED: { label: 'Complaint registered', recipients: ['CUSTOMER'] },
  TICKET_REPLY: { label: 'Reply on complaint', recipients: ['CUSTOMER'] },
  TICKET_RESOLVED: { label: 'Complaint resolved', recipients: ['CUSTOMER'] },
  WALLET_LOW: { label: 'Wallet balance low', recipients: ['CUSTOMER'] },
  OUTSTANDING_STATEMENT: { label: 'Outstanding statement / ledger', recipients: ['CUSTOMER'] },
} as const satisfies Record<string, { label: string; recipients: readonly Recipient[] }>;
export type EventKey = keyof typeof EVENTS;

/** Tracking event code -> alert event. */
export const TRACKING_EVENTS: Record<string, EventKey> = {
  BOOKED: 'AWB_BOOKED',
  PICKED_UP: 'PICKED_UP',
  IN_SCANNED: 'IN_SCANNED',
  IN_TRANSIT: 'IN_TRANSIT',
  OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
  DELIVERED: 'DELIVERED',
  ON_HOLD: 'EXCEPTION',
  RTO: 'EXCEPTION',
};

/** Placeholders each event can use (shown in the template editor). */
const SHIPMENT_VARS = ['awbNo', 'referenceNo', 'referenceLine', 'customerName', 'shipperName', 'consigneeName', 'destCity', 'destCountry', 'service', 'pieces', 'weight', 'status', 'update', 'location', 'eventTime', 'receiverName', 'forwardingNo', 'trackUrl', 'docUrl', 'podUrl', 'companyName'];
const PICKUP_VARS = ['pickupNo', 'pickupDate', 'timeSlot', 'contactName', 'pieces', 'address', 'reason', 'sheetNo', 'staffName', 'customerName', 'companyName'];
const DIGEST_VARS = ['date', 'count', 'list', 'reportUrl', 'customerName', 'companyName'];
export const EVENT_VARS: Record<EventKey, string[]> = {
  AWB_BOOKED: SHIPMENT_VARS,
  AWB_DOCUMENTS: SHIPMENT_VARS,
  LABEL_CREATED: SHIPMENT_VARS,
  LABEL_PRINTED: SHIPMENT_VARS,
  LABEL_REPRINTED: SHIPMENT_VARS,
  PICKUP_REQUESTED: PICKUP_VARS,
  PICKUP_ASSIGNED: PICKUP_VARS,
  PICKUP_DONE: PICKUP_VARS,
  PICKUP_CANCELLED: PICKUP_VARS,
  PICKED_UP: SHIPMENT_VARS,
  IN_SCANNED: SHIPMENT_VARS,
  IN_TRANSIT: SHIPMENT_VARS,
  TRACKING_UPDATE: SHIPMENT_VARS,
  OUT_FOR_DELIVERY: SHIPMENT_VARS,
  DELIVERY_OTP: [...SHIPMENT_VARS, 'otp'],
  DELIVERED: SHIPMENT_VARS,
  EXCEPTION: SHIPMENT_VARS,
  AWB_VOID: [...SHIPMENT_VARS, 'reason'],
  WEIGHT_CHANGED: [...SHIPMENT_VARS, 'oldWeight', 'newWeight'],
  FORWARDING_NO_CHANGED: [...SHIPMENT_VARS, 'oldForwardingNo'],
  EXTRA_CHARGES: [...SHIPMENT_VARS, 'charges', 'amount'],
  AWB_COMMENT: [...SHIPMENT_VARS, 'comment', 'staffName'],
  PAYMENT_LINK: [...SHIPMENT_VARS, 'amount', 'payUrl'],
  BALANCE_DUE: [...SHIPMENT_VARS, 'amount'],
  KYC_PENDING: ['awbNo', 'consigneeName', 'customerName', 'companyName', 'missing'],
  DAILY_BOOKINGS: DIGEST_VARS,
  DAILY_WEIGHT_CHANGES: DIGEST_VARS,
  DAILY_INSCAN: DIGEST_VARS,
  INVENTORY: DIGEST_VARS,
  MIS_REPORT: [...DIGEST_VARS, 'reportName'],
  INVOICE_RAISED: ['invoiceNo', 'invoiceDate', 'periodFrom', 'periodTo', 'awbCount', 'taxable', 'amount', 'customerName', 'companyName'],
  CREDIT_NOTE: ['noteNo', 'kind', 'date', 'amount', 'reason', 'customerName', 'companyName'],
  PAYMENT_RECEIVED: ['receiptNo', 'date', 'amount', 'tds', 'mode', 'reference', 'customerName', 'companyName'],
  CREDIT_LIMIT: ['limit', 'exposure', 'awbNo', 'customerName', 'companyName'],
  AGING_DUE: ['ageingLimit', 'oldestInvoice', 'oldestDays', 'outstanding', 'customerName', 'companyName'],
  ACCOUNT_ACTIVATED: ['userName', 'loginId', 'portalUrl', 'customerName', 'companyName'],
  TICKET_OPENED: ['ticketNo', 'subject', 'awbNo', 'customerName', 'companyName'],
  TICKET_REPLY: ['ticketNo', 'subject', 'awbNo', 'reply', 'staffName', 'customerName', 'companyName'],
  TICKET_RESOLVED: ['ticketNo', 'subject', 'awbNo', 'resolution', 'customerName', 'companyName'],
  WALLET_LOW: ['balance', 'lowAlert', 'awbNo', 'customerName', 'companyName'],
  OUTSTANDING_STATEMENT: ['asOn', 'outstanding', 'invoiceCount', 'oldestInvoice', 'oldestDays', 'invoiceList', 'ledgerUrl', 'customerName', 'companyName'],
};

/**
 * Starting text for every event, used for any channel / recipient that has no
 * hand-written default below. Staff edit them on the Alerts page.
 */
export const EVENT_TEXT: Record<EventKey, { subject: string; body: string; short: string }> = {
  AWB_BOOKED: { subject: 'AWB {{awbNo}} booked to {{destCity}}, {{destCountry}}', body: 'AWB {{awbNo}}{{referenceLine}} for {{consigneeName}}, {{destCity}} ({{destCountry}}) is booked on {{service}}: {{pieces}} pcs, {{weight}} kg.\n\nTrack: {{trackUrl}}', short: 'AWB {{awbNo}} booked to {{destCity}}. Track {{trackUrl}} - {{companyName}}' },
  AWB_DOCUMENTS: { subject: 'AWB {{awbNo}} documents', body: 'AWB {{awbNo}}{{referenceLine}} for {{consigneeName}}, {{destCity}} is booked. Open the AWB PDF here: {{docUrl}}\n\nTrack: {{trackUrl}}', short: 'AWB {{awbNo}} PDF: {{docUrl}} - {{companyName}}' },
  LABEL_CREATED: { subject: 'Label ready for AWB {{awbNo}}', body: 'The carrier label for AWB {{awbNo}} (forwarding no. {{forwardingNo}}) is ready: {{docUrl}}', short: 'Label ready for AWB {{awbNo}}: {{docUrl}} - {{companyName}}' },
  LABEL_PRINTED: { subject: 'Label printed for AWB {{awbNo}}', body: 'The label for AWB {{awbNo}} to {{consigneeName}}, {{destCity}} is printed: {{docUrl}}', short: 'Label printed for AWB {{awbNo}}. {{docUrl}} - {{companyName}}' },
  LABEL_REPRINTED: { subject: 'Label printed again for AWB {{awbNo}}', body: 'The label for AWB {{awbNo}} was printed again: {{docUrl}}', short: 'Label printed again for AWB {{awbNo}}. - {{companyName}}' },
  PICKUP_REQUESTED: { subject: 'Pickup {{pickupNo}} booked for {{pickupDate}}', body: 'Pickup {{pickupNo}} is booked for {{pickupDate}} {{timeSlot}} at {{address}} ({{pieces}} pcs). Contact: {{contactName}}.', short: 'Pickup {{pickupNo}} booked for {{pickupDate}} {{timeSlot}}. - {{companyName}}' },
  PICKUP_ASSIGNED: { subject: 'Pickup {{pickupNo}} is on the way', body: 'Pickup {{pickupNo}} for {{pickupDate}} is given to {{staffName}} (sheet {{sheetNo}}).', short: 'Pickup {{pickupNo}}: {{staffName}} will come for pickup on {{pickupDate}}. - {{companyName}}' },
  PICKUP_DONE: { subject: 'Pickup {{pickupNo}} done', body: 'We have picked up {{pieces}} pcs for pickup {{pickupNo}}. Thank you.', short: 'Pickup {{pickupNo}} done, {{pieces}} pcs. - {{companyName}}' },
  PICKUP_CANCELLED: { subject: 'Pickup {{pickupNo}} cancelled', body: 'Pickup {{pickupNo}} for {{pickupDate}} is cancelled. {{reason}}', short: 'Pickup {{pickupNo}} cancelled. {{reason}} - {{companyName}}' },
  PICKED_UP: { subject: 'AWB {{awbNo}} picked up', body: 'We have picked up AWB {{awbNo}} for {{consigneeName}}, {{destCity}}.\n\nTrack: {{trackUrl}}', short: 'AWB {{awbNo}} picked up. Track {{trackUrl}} - {{companyName}}' },
  IN_SCANNED: { subject: 'AWB {{awbNo}} received at our hub', body: 'AWB {{awbNo}} for {{consigneeName}}, {{destCity}} is received at {{location}} ({{weight}} kg).\n\nTrack: {{trackUrl}}', short: 'AWB {{awbNo}} received at our hub. - {{companyName}}' },
  IN_TRANSIT: { subject: 'AWB {{awbNo}} is on the way', body: 'AWB {{awbNo}} to {{destCity}}, {{destCountry}} is in transit: {{update}}.\n\nTrack: {{trackUrl}}', short: 'AWB {{awbNo}} is in transit. Track {{trackUrl}} - {{companyName}}' },
  TRACKING_UPDATE: { subject: 'AWB {{awbNo}}: {{status}}', body: 'AWB {{awbNo}} to {{destCity}}, {{destCountry}}: {{update}} ({{location}}, {{eventTime}}).\n\nTrack: {{trackUrl}}', short: 'AWB {{awbNo}}: {{update}}. - {{companyName}}' },
  OUT_FOR_DELIVERY: { subject: 'AWB {{awbNo}} out for delivery', body: 'AWB {{awbNo}} for {{consigneeName}} is out for delivery in {{location}}.\n\nTrack: {{trackUrl}}', short: 'AWB {{awbNo}} is out for delivery today. Track {{trackUrl}} - {{companyName}}' },
  DELIVERY_OTP: { subject: 'Delivery OTP for AWB {{awbNo}}: {{otp}}', body: 'AWB {{awbNo}} is out for delivery. Please share OTP {{otp}} with our delivery person to receive it.', short: 'OTP {{otp}} for delivery of AWB {{awbNo}}. Share it only with our delivery person. - {{companyName}}' },
  DELIVERED: { subject: 'Delivered: AWB {{awbNo}} to {{consigneeName}}', body: 'AWB {{awbNo}} was delivered to {{consigneeName}}, {{destCity}} on {{eventTime}}. Received by {{receiverName}}.{{podUrl}}', short: 'AWB {{awbNo}} delivered to {{consigneeName}} on {{eventTime}}. - {{companyName}}' },
  EXCEPTION: { subject: 'Attention needed: AWB {{awbNo}} is {{status}}', body: 'AWB {{awbNo}} for {{consigneeName}}, {{destCity}} needs attention: {{update}} ({{location}}).', short: 'AWB {{awbNo}} is {{status}}: {{update}}. - {{companyName}}' },
  AWB_VOID: { subject: 'AWB {{awbNo}} cancelled', body: 'AWB {{awbNo}} for {{consigneeName}}, {{destCity}} is cancelled. {{reason}}', short: 'AWB {{awbNo}} cancelled. - {{companyName}}' },
  WEIGHT_CHANGED: { subject: 'Weight changed for AWB {{awbNo}}', body: 'The chargeable weight of AWB {{awbNo}} changed from {{oldWeight}} kg to {{newWeight}} kg.', short: 'AWB {{awbNo}} weight changed {{oldWeight}} -> {{newWeight}} kg. - {{companyName}}' },
  FORWARDING_NO_CHANGED: { subject: 'New tracking no. for AWB {{awbNo}}', body: 'AWB {{awbNo}} now moves under forwarding no. {{forwardingNo}} (was {{oldForwardingNo}}).\n\nTrack: {{trackUrl}}', short: 'AWB {{awbNo}} forwarding no. is now {{forwardingNo}}. - {{companyName}}' },
  EXTRA_CHARGES: { subject: 'Extra charges on AWB {{awbNo}}', body: 'These charges were added to AWB {{awbNo}}: {{charges}}. Total extra: Rs {{amount}}.', short: 'Extra charges Rs {{amount}} on AWB {{awbNo}}. - {{companyName}}' },
  AWB_COMMENT: { subject: 'Update on AWB {{awbNo}}', body: '{{staffName}} wrote on AWB {{awbNo}}:\n\n{{comment}}', short: 'AWB {{awbNo}}: {{comment}} - {{companyName}}' },
  PAYMENT_LINK: { subject: 'Pay Rs {{amount}} for AWB {{awbNo}}', body: 'Please pay Rs {{amount}} for AWB {{awbNo}} here: {{payUrl}}', short: 'Pay Rs {{amount}} for AWB {{awbNo}}: {{payUrl}} - {{companyName}}' },
  BALANCE_DUE: { subject: 'Balance Rs {{amount}} for AWB {{awbNo}}', body: 'Rs {{amount}} is still to be paid for AWB {{awbNo}}.', short: 'Balance Rs {{amount}} to pay for AWB {{awbNo}}. - {{companyName}}' },
  KYC_PENDING: { subject: 'KYC needed for AWB {{awbNo}}', body: 'We need KYC ({{missing}}) to move AWB {{awbNo}} for {{consigneeName}}. Please share it.', short: 'KYC ({{missing}}) needed for AWB {{awbNo}}. - {{companyName}}' },
  DAILY_BOOKINGS: { subject: 'Bookings on {{date}}: {{count}} AWBs', body: 'AWBs booked on {{date}} ({{count}}):\n\n{{list}}\n\n{{reportUrl}}', short: '{{count}} AWBs booked on {{date}}. - {{companyName}}' },
  DAILY_WEIGHT_CHANGES: { subject: 'Weight changes on {{date}}: {{count}} AWBs', body: 'AWBs whose weight changed ({{count}}):\n\n{{list}}', short: '{{count}} AWBs had weight changes on {{date}}. - {{companyName}}' },
  DAILY_INSCAN: { subject: 'In-scanned on {{date}}: {{count}} AWBs', body: 'AWBs received at our hub on {{date}} ({{count}}):\n\n{{list}}', short: '{{count}} AWBs in-scanned on {{date}}. - {{companyName}}' },
  INVENTORY: { subject: 'Your AWBs at our hub on {{date}}: {{count}}', body: 'AWBs received but not yet dispatched ({{count}}):\n\n{{list}}', short: '{{count}} AWBs waiting at our hub. - {{companyName}}' },
  MIS_REPORT: { subject: '{{reportName}} for {{date}}', body: '{{reportName}} ({{count}} rows) is ready: {{reportUrl}}', short: '{{reportName}} is ready: {{reportUrl}} - {{companyName}}' },
  INVOICE_RAISED: { subject: 'Invoice {{invoiceNo}} for Rs {{amount}}', body: 'Invoice {{invoiceNo}} dated {{invoiceDate}} for {{awbCount}} AWBs ({{periodFrom}} to {{periodTo}}) is raised for Rs {{amount}}.', short: 'Invoice {{invoiceNo}} for Rs {{amount}} raised. - {{companyName}}' },
  CREDIT_NOTE: { subject: '{{kind}} {{noteNo}} for Rs {{amount}}', body: '{{kind}} {{noteNo}} dated {{date}} for Rs {{amount}} is issued. {{reason}}', short: '{{kind}} {{noteNo}} for Rs {{amount}}. - {{companyName}}' },
  PAYMENT_RECEIVED: { subject: 'Payment received: Rs {{amount}} ({{receiptNo}})', body: 'We have received Rs {{amount}} on {{date}} by {{mode}} {{reference}}. Receipt {{receiptNo}}.', short: 'Received Rs {{amount}} with thanks, receipt {{receiptNo}}. - {{companyName}}' },
  CREDIT_LIMIT: { subject: 'Credit limit crossed', body: 'Your outstanding and unbilled amount (Rs {{exposure}}) is above your credit limit of Rs {{limit}}. Please make a payment so that bookings continue.', short: 'Credit limit Rs {{limit}} crossed (Rs {{exposure}}). Please pay. - {{companyName}}' },
  AGING_DUE: { subject: 'Invoices unpaid for over {{ageingLimit}} days', body: 'Invoice {{oldestInvoice}} is unpaid for {{oldestDays}} days. Total outstanding: Rs {{outstanding}}. Please pay.', short: 'Invoice {{oldestInvoice}} unpaid for {{oldestDays}} days. Please pay. - {{companyName}}' },
  ACCOUNT_ACTIVATED: { subject: 'Your account is active', body: 'Your account {{loginId}} is active. Log in here: {{portalUrl}}', short: 'Your account {{loginId}} is active: {{portalUrl}} - {{companyName}}' },
  TICKET_OPENED: { subject: 'Complaint {{ticketNo}} registered: {{subject}}', body: 'We have registered your complaint {{ticketNo}} ({{subject}}) {{awbNo}}.', short: 'Complaint {{ticketNo}} registered. - {{companyName}}' },
  TICKET_REPLY: { subject: 'Update on complaint {{ticketNo}}', body: '{{staffName}} replied on complaint {{ticketNo}}:\n\n{{reply}}', short: 'Reply on complaint {{ticketNo}}. - {{companyName}}' },
  TICKET_RESOLVED: { subject: 'Complaint {{ticketNo}} resolved', body: 'Complaint {{ticketNo}} ({{subject}}) is resolved.\n\n{{resolution}}', short: 'Complaint {{ticketNo}} resolved. - {{companyName}}' },
  WALLET_LOW: { subject: 'Wallet balance low: Rs {{balance}}', body: 'Your wallet balance is Rs {{balance}}, below Rs {{lowAlert}}. Please recharge.', short: 'Wallet balance low: Rs {{balance}}. - {{companyName}}' },
  OUTSTANDING_STATEMENT: { subject: 'Outstanding as on {{asOn}}: Rs {{outstanding}}', body: 'Your outstanding as on {{asOn}} is Rs {{outstanding}} against {{invoiceCount}} invoices:\n\n{{invoiceList}}\n\nLedger: {{ledgerUrl}}', short: 'Outstanding Rs {{outstanding}} as on {{asOn}}. - {{companyName}}' },
};

interface Default {
  event: EventKey;
  channel: Channel;
  recipient: Recipient;
  active: boolean;
  subject?: string;
  body: string;
}

const sign = '\n\nRegards,\n{{companyName}}';
const shortTrack = 'Track: {{trackUrl}}';

/** Emails to the customer for money and complaints are on by default; SMS / WhatsApp wait for approved provider templates. */
export const DEFAULT_TEMPLATES: Default[] = [
  // Shipments: email to customer
  { event: 'AWB_BOOKED', channel: 'EMAIL', recipient: 'CUSTOMER', active: false, subject: 'AWB {{awbNo}} booked to {{destCity}}, {{destCountry}}', body: 'Dear {{customerName}},\n\nAWB {{awbNo}} for {{consigneeName}}, {{destCity}} ({{destCountry}}) is booked on {{service}}: {{pieces}} pcs, {{weight}} kg.\n\n' + shortTrack + sign },
  { event: 'PICKED_UP', channel: 'EMAIL', recipient: 'CUSTOMER', active: false, subject: 'AWB {{awbNo}} picked up', body: 'Dear {{customerName}},\n\nWe have picked up AWB {{awbNo}} for {{consigneeName}}, {{destCity}}.\n\n' + shortTrack + sign },
  { event: 'IN_TRANSIT', channel: 'EMAIL', recipient: 'CUSTOMER', active: false, subject: 'AWB {{awbNo}} is on the way', body: 'Dear {{customerName}},\n\nAWB {{awbNo}} to {{destCity}}, {{destCountry}} is in transit: {{update}}.\n\n' + shortTrack + sign },
  { event: 'OUT_FOR_DELIVERY', channel: 'EMAIL', recipient: 'CUSTOMER', active: false, subject: 'AWB {{awbNo}} out for delivery', body: 'Dear {{customerName}},\n\nAWB {{awbNo}} for {{consigneeName}} is out for delivery in {{location}}.\n\n' + shortTrack + sign },
  { event: 'DELIVERED', channel: 'EMAIL', recipient: 'CUSTOMER', active: true, subject: 'Delivered: AWB {{awbNo}} to {{consigneeName}}', body: 'Dear {{customerName}},\n\nAWB {{awbNo}} was delivered to {{consigneeName}}, {{destCity}} on {{eventTime}}. Received by: {{receiverName}}.\n\n' + shortTrack + sign },
  { event: 'EXCEPTION', channel: 'EMAIL', recipient: 'CUSTOMER', active: true, subject: 'Attention needed: AWB {{awbNo}} is {{status}}', body: 'Dear {{customerName}},\n\nAWB {{awbNo}} for {{consigneeName}}, {{destCity}} needs attention: {{update}} ({{location}}, {{eventTime}}).\n\nOur team is working on it. Reply to this email or raise a complaint on the portal if you need help.\n\n' + shortTrack + sign },
  // Shipments: SMS / WhatsApp to the consignee and the customer
  { event: 'AWB_BOOKED', channel: 'SMS', recipient: 'SHIPPER', active: false, body: 'AWB {{awbNo}} booked to {{destCity}}. Track {{trackUrl}} - {{companyName}}' },
  { event: 'OUT_FOR_DELIVERY', channel: 'SMS', recipient: 'CONSIGNEE', active: false, body: 'Your parcel AWB {{awbNo}} from {{shipperName}} is out for delivery today. Track {{trackUrl}} - {{companyName}}' },
  { event: 'DELIVERED', channel: 'SMS', recipient: 'CUSTOMER', active: false, body: 'AWB {{awbNo}} delivered to {{consigneeName}}, {{destCity}} on {{eventTime}}. - {{companyName}}' },
  { event: 'AWB_BOOKED', channel: 'WHATSAPP', recipient: 'CONSIGNEE', active: false, body: 'Hello {{consigneeName}}, a parcel from {{shipperName}} is on its way to you. AWB {{awbNo}}. Track: {{trackUrl}}' },
  { event: 'OUT_FOR_DELIVERY', channel: 'WHATSAPP', recipient: 'CONSIGNEE', active: false, body: 'Hello {{consigneeName}}, your parcel AWB {{awbNo}} from {{shipperName}} is out for delivery. Track: {{trackUrl}}' },
  { event: 'DELIVERED', channel: 'WHATSAPP', recipient: 'CUSTOMER', active: false, body: 'AWB {{awbNo}} delivered to {{consigneeName}}, {{destCity}} on {{eventTime}}. Received by {{receiverName}}.' },
  { event: 'EXCEPTION', channel: 'WHATSAPP', recipient: 'CUSTOMER', active: false, body: 'AWB {{awbNo}} for {{consigneeName}} is {{status}}: {{update}}. We are on it. - {{companyName}}' },
  // Billing
  { event: 'INVOICE_RAISED', channel: 'EMAIL', recipient: 'CUSTOMER', active: true, subject: 'Invoice {{invoiceNo}} for Rs {{amount}}', body: 'Dear {{customerName}},\n\nInvoice {{invoiceNo}} dated {{invoiceDate}} for {{awbCount}} AWBs ({{periodFrom}} to {{periodTo}}) is raised for Rs {{amount}} including GST.\n\nYou can view and print it on the customer portal under Invoices & ledger.' + sign },
  { event: 'INVOICE_RAISED', channel: 'WHATSAPP', recipient: 'CUSTOMER', active: false, body: 'Invoice {{invoiceNo}} dated {{invoiceDate}} for Rs {{amount}} is raised. - {{companyName}}' },
  { event: 'PAYMENT_RECEIVED', channel: 'EMAIL', recipient: 'CUSTOMER', active: true, subject: 'Payment received: Rs {{amount}} ({{receiptNo}})', body: 'Dear {{customerName}},\n\nThank you. We have received Rs {{amount}} on {{date}} by {{mode}} {{reference}}. TDS: Rs {{tds}}. Receipt no. {{receiptNo}}.' + sign },
  { event: 'PAYMENT_RECEIVED', channel: 'SMS', recipient: 'CUSTOMER', active: false, body: 'Received Rs {{amount}} with thanks, receipt {{receiptNo}}. - {{companyName}}' },
  // Complaints
  { event: 'TICKET_OPENED', channel: 'EMAIL', recipient: 'CUSTOMER', active: true, subject: 'Complaint {{ticketNo}} registered: {{subject}}', body: 'Dear {{customerName}},\n\nWe have registered your complaint {{ticketNo}} ({{subject}}) {{awbNo}}. Our team will update you soon.' + sign },
  { event: 'TICKET_REPLY', channel: 'EMAIL', recipient: 'CUSTOMER', active: true, subject: 'Update on complaint {{ticketNo}}: {{subject}}', body: 'Dear {{customerName}},\n\n{{staffName}} replied on complaint {{ticketNo}}:\n\n{{reply}}\n\nYou can reply on the customer portal under Complaints.' + sign },
  { event: 'WALLET_LOW', channel: 'EMAIL', recipient: 'CUSTOMER', active: true, subject: 'Wallet balance low: Rs {{balance}}', body: 'Dear {{customerName}},\n\nYour prepaid wallet balance is now Rs {{balance}}, below Rs {{lowAlert}}. Please recharge so that new bookings are not stopped.\n\nYou can see the wallet statement on the customer portal under Wallet.' + sign },
  { event: 'WALLET_LOW', channel: 'SMS', recipient: 'CUSTOMER', active: false, body: 'Wallet balance low: Rs {{balance}}. Please recharge to keep booking. - {{companyName}}' },
  { event: 'WALLET_LOW', channel: 'WHATSAPP', recipient: 'CUSTOMER', active: false, body: 'Your wallet balance is Rs {{balance}} (below Rs {{lowAlert}}). Please recharge to keep booking. - {{companyName}}' },
  { event: 'TICKET_RESOLVED', channel: 'EMAIL', recipient: 'CUSTOMER', active: true, subject: 'Complaint {{ticketNo}} resolved', body: 'Dear {{customerName}},\n\nComplaint {{ticketNo}} ({{subject}}) is resolved.\n\n{{resolution}}\n\nIf anything is still not right, reply on the portal and we will reopen it.' + sign },
  { event: 'OUTSTANDING_STATEMENT', channel: 'EMAIL', recipient: 'CUSTOMER', active: true, subject: 'Outstanding as on {{asOn}}: Rs {{outstanding}}', body: 'Dear {{customerName}},\n\nYour outstanding as on {{asOn}} is Rs {{outstanding}} against {{invoiceCount}} invoices. The oldest unpaid invoice is {{oldestInvoice}} ({{oldestDays}} days).\n\n{{invoiceList}}\n\nPlease arrange the payment. You can see the full ledger on the customer portal under Invoices & ledger.' + sign },
  { event: 'TICKET_OPENED', channel: 'SMS', recipient: 'CUSTOMER', active: false, body: 'Complaint {{ticketNo}} registered. We will update you soon. - {{companyName}}' },
];

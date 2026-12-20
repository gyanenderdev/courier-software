/** Alert events, who can get them, and the starting texts. Staff edit the texts later. */

export type Channel = 'EMAIL' | 'SMS' | 'WHATSAPP';
export type Recipient = 'CUSTOMER' | 'CONSIGNEE' | 'SHIPPER';

export const EVENTS = {
  AWB_BOOKED: { label: 'AWB booked', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  PICKED_UP: { label: 'Picked up', recipients: ['CUSTOMER', 'SHIPPER'] },
  IN_TRANSIT: { label: 'In transit (first update)', recipients: ['CUSTOMER', 'CONSIGNEE'] },
  OUT_FOR_DELIVERY: { label: 'Out for delivery', recipients: ['CUSTOMER', 'CONSIGNEE'] },
  DELIVERED: { label: 'Delivered', recipients: ['CUSTOMER', 'SHIPPER', 'CONSIGNEE'] },
  EXCEPTION: { label: 'On hold / return (RTO)', recipients: ['CUSTOMER', 'SHIPPER'] },
  INVOICE_RAISED: { label: 'Invoice raised', recipients: ['CUSTOMER'] },
  PAYMENT_RECEIVED: { label: 'Payment received', recipients: ['CUSTOMER'] },
  TICKET_OPENED: { label: 'Complaint registered', recipients: ['CUSTOMER'] },
  TICKET_REPLY: { label: 'Reply on complaint', recipients: ['CUSTOMER'] },
  TICKET_RESOLVED: { label: 'Complaint resolved', recipients: ['CUSTOMER'] },
  WALLET_LOW: { label: 'Wallet balance low', recipients: ['CUSTOMER'] },
  OUTSTANDING_STATEMENT: { label: 'Weekly outstanding (Monday 10 AM)', recipients: ['CUSTOMER'] },
} as const satisfies Record<string, { label: string; recipients: readonly Recipient[] }>;
export type EventKey = keyof typeof EVENTS;

/** Tracking event code -> alert event. */
export const TRACKING_EVENTS: Record<string, EventKey> = {
  BOOKED: 'AWB_BOOKED',
  PICKED_UP: 'PICKED_UP',
  IN_TRANSIT: 'IN_TRANSIT',
  OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
  DELIVERED: 'DELIVERED',
  ON_HOLD: 'EXCEPTION',
  RTO: 'EXCEPTION',
};

/** Placeholders each event can use (shown in the template editor). */
const SHIPMENT_VARS = ['awbNo', 'referenceNo', 'customerName', 'shipperName', 'consigneeName', 'destCity', 'destCountry', 'service', 'pieces', 'weight', 'status', 'update', 'location', 'eventTime', 'receiverName', 'trackUrl', 'companyName'];
export const EVENT_VARS: Record<EventKey, string[]> = {
  AWB_BOOKED: SHIPMENT_VARS,
  PICKED_UP: SHIPMENT_VARS,
  IN_TRANSIT: SHIPMENT_VARS,
  OUT_FOR_DELIVERY: SHIPMENT_VARS,
  DELIVERED: SHIPMENT_VARS,
  EXCEPTION: SHIPMENT_VARS,
  INVOICE_RAISED: ['invoiceNo', 'invoiceDate', 'periodFrom', 'periodTo', 'awbCount', 'taxable', 'amount', 'customerName', 'companyName'],
  PAYMENT_RECEIVED: ['receiptNo', 'date', 'amount', 'tds', 'mode', 'reference', 'customerName', 'companyName'],
  TICKET_OPENED: ['ticketNo', 'subject', 'awbNo', 'customerName', 'companyName'],
  TICKET_REPLY: ['ticketNo', 'subject', 'awbNo', 'reply', 'staffName', 'customerName', 'companyName'],
  TICKET_RESOLVED: ['ticketNo', 'subject', 'awbNo', 'resolution', 'customerName', 'companyName'],
  WALLET_LOW: ['balance', 'lowAlert', 'awbNo', 'customerName', 'companyName'],
  OUTSTANDING_STATEMENT: ['asOn', 'outstanding', 'invoiceCount', 'oldestInvoice', 'oldestDays', 'invoiceList', 'customerName', 'companyName'],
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

/**
 * Which customer switch sends which alert. A customer whose switches were
 * saved gets an alert governed here only when one of its switches is on; a
 * customer who never saved switches keeps the template's own on / off.
 */
import { Channel, EventKey, Recipient } from './templates';

type Rule = readonly [EventKey, Channel, Recipient];

export const NOTIFY_SWITCHES: Record<string, readonly Rule[]> = {
  // SMS
  customer_booking_sms: [['AWB_BOOKED', 'SMS', 'CUSTOMER']],
  shipper_booking_sms: [['AWB_BOOKED', 'SMS', 'SHIPPER']],
  consignee_booking_sms: [['AWB_BOOKED', 'SMS', 'CONSIGNEE']],
  customer_delivery_sms: [['DELIVERED', 'SMS', 'CUSTOMER']],
  shipper_delivery_sms: [['DELIVERED', 'SMS', 'SHIPPER']],
  consignee_delivery_sms: [['DELIVERED', 'SMS', 'CONSIGNEE']],
  customer_pickup_sms: [['PICKUP_REQUESTED', 'SMS', 'CUSTOMER']],
  shipper_pickup_sms: [['PICKUP_REQUESTED', 'SMS', 'SHIPPER']],
  consignee_pickup_sms: [['PICKUP_REQUESTED', 'SMS', 'CONSIGNEE']],
  customer_pickup_sheet_sms: [['PICKUP_ASSIGNED', 'SMS', 'CUSTOMER']],
  shipper_pickup_sheet_sms: [['PICKUP_ASSIGNED', 'SMS', 'SHIPPER']],
  consignee_pickup_sheet_sms: [['PICKUP_ASSIGNED', 'SMS', 'CONSIGNEE']],
  customer_outstanding_sms: [['OUTSTANDING_STATEMENT', 'SMS', 'CUSTOMER']],
  invoice_generation_sms_to_customer: [['INVOICE_RAISED', 'SMS', 'CUSTOMER']],
  send_out_for_delivery_to_consignee: [['OUT_FOR_DELIVERY', 'SMS', 'CONSIGNEE']],
  send_out_for_delivery_to_shipper: [['OUT_FOR_DELIVERY', 'SMS', 'SHIPPER']],
  send_out_for_delivery_to_customer: [['OUT_FOR_DELIVERY', 'SMS', 'CUSTOMER']],
  send_payment_gateway_sms_to_consignee: [['PAYMENT_LINK', 'SMS', 'CONSIGNEE']],
  // Other
  send_account_active_email: [['ACCOUNT_ACTIVATED', 'EMAIL', 'CUSTOMER']],
  send_account_active_whatsapp: [['ACCOUNT_ACTIVATED', 'WHATSAPP', 'CUSTOMER']],
  customer_auto_mis_project_wise: [['MIS_REPORT', 'EMAIL', 'CUSTOMER']],
  customer_auto_mis_void_docket: [['MIS_REPORT', 'EMAIL', 'CUSTOMER']],
  customer_auto_mis_hold_docket: [['MIS_REPORT', 'EMAIL', 'CUSTOMER']],
  automatic_docket_pdf_email: [],
  manual_docket_pdf_email: [],
  // WhatsApp
  customer_booking_whatsapp: [['AWB_BOOKED', 'WHATSAPP', 'CUSTOMER']],
  shipper_booking_whatsapp: [['AWB_BOOKED', 'WHATSAPP', 'SHIPPER']],
  consignee_booking_whatsapp: [['AWB_BOOKED', 'WHATSAPP', 'CONSIGNEE']],
  customized_booking_whatsapp_to_shipper: [['AWB_BOOKED', 'WHATSAPP', 'SHIPPER']],
  customized_booking_whatsapp_to_consignee: [['AWB_BOOKED', 'WHATSAPP', 'CONSIGNEE']],
  customer_delivery_whatsapp: [['DELIVERED', 'WHATSAPP', 'CUSTOMER']],
  shipper_delivery_whatsapp: [['DELIVERED', 'WHATSAPP', 'SHIPPER']],
  consignee_delivery_whatsapp: [['DELIVERED', 'WHATSAPP', 'CONSIGNEE']],
  customer_pickup_whatsapp: [['PICKUP_REQUESTED', 'WHATSAPP', 'CUSTOMER']],
  shipper_pickup_whatsapp: [['PICKUP_REQUESTED', 'WHATSAPP', 'SHIPPER']],
  consignee_pickup_whatsapp: [['PICKUP_REQUESTED', 'WHATSAPP', 'CONSIGNEE']],
  customer_pickup_sheet_whatsapp: [['PICKUP_ASSIGNED', 'WHATSAPP', 'CUSTOMER']],
  shipper_pickup_sheet_whatsapp: [['PICKUP_ASSIGNED', 'WHATSAPP', 'SHIPPER']],
  consignee_pickup_sheet_whatsapp: [['PICKUP_ASSIGNED', 'WHATSAPP', 'CONSIGNEE']],
  pickup_done_whatsapp_to_customer: [['PICKUP_DONE', 'WHATSAPP', 'CUSTOMER']],
  pickup_done_whatsapp_to_pickup: [['PICKUP_DONE', 'WHATSAPP', 'SHIPPER']],
  pickup_done_whatsapp_to_consignee: [['PICKUP_DONE', 'WHATSAPP', 'CONSIGNEE']],
  pickup_cancellation_whatsapp_to_customer: [['PICKUP_CANCELLED', 'WHATSAPP', 'CUSTOMER']],
  pickup_cancellation_whatsapp_to_shipper: [['PICKUP_CANCELLED', 'WHATSAPP', 'SHIPPER']],
  pickup_cancellation_whatsapp_to_consignee: [['PICKUP_CANCELLED', 'WHATSAPP', 'CONSIGNEE']],
  send_balance_amt_to_shipper: [['BALANCE_DUE', 'WHATSAPP', 'SHIPPER']],
  customer_outstanding_whatsapp_to_customer: [['OUTSTANDING_STATEMENT', 'WHATSAPP', 'CUSTOMER']],
  customer_aging_due_whatsapp: [['AGING_DUE', 'WHATSAPP', 'CUSTOMER']],
  send_booking_whatsapp_with_attachment_customer: [['AWB_DOCUMENTS', 'WHATSAPP', 'CUSTOMER']],
  send_booking_whatsapp_with_attachment_shipper: [['AWB_DOCUMENTS', 'WHATSAPP', 'SHIPPER']],
  send_booking_whatsapp_with_attachment_consignee: [['AWB_DOCUMENTS', 'WHATSAPP', 'CONSIGNEE']],
  send_awb_pdf_on_whatsapp_to_customer: [['AWB_DOCUMENTS', 'WHATSAPP', 'CUSTOMER']],
  send_awb_pdf_on_whatsapp_to_shipper: [['AWB_DOCUMENTS', 'WHATSAPP', 'SHIPPER']],
  send_awb_pdf_on_whatsapp_to_consignee: [['AWB_DOCUMENTS', 'WHATSAPP', 'CONSIGNEE']],
  send_kyc_not_update_consignee: [['KYC_PENDING', 'WHATSAPP', 'CONSIGNEE']],
  send_kyc_not_update_customer: [['KYC_PENDING', 'WHATSAPP', 'CUSTOMER']],
  send_whatsapp_when_awb_is_in_drs_state: [['OUT_FOR_DELIVERY', 'WHATSAPP', 'CUSTOMER']],
  send_label_print_whatsapp_to_customer: [['LABEL_PRINTED', 'WHATSAPP', 'CUSTOMER']],
  send_label_print_whatsapp_to_shipper: [['LABEL_PRINTED', 'WHATSAPP', 'SHIPPER']],
  send_label_print_whatsapp_to_consignee: [['LABEL_PRINTED', 'WHATSAPP', 'CONSIGNEE']],
  send_label_re_print_whatsapp_to_customer: [['LABEL_REPRINTED', 'WHATSAPP', 'CUSTOMER']],
  send_label_re_print_whatsapp_to_shipper: [['LABEL_REPRINTED', 'WHATSAPP', 'SHIPPER']],
  send_label_re_print_whatsapp_to_consignee: [['LABEL_REPRINTED', 'WHATSAPP', 'CONSIGNEE']],
  send_whatsapp_credit_limit_notify: [['CREDIT_LIMIT', 'WHATSAPP', 'CUSTOMER']],
  send_receipt_whatsapp_to_customer: [['PAYMENT_RECEIVED', 'WHATSAPP', 'CUSTOMER']],
  send_invoice_whatsapp_to_customer: [['INVOICE_RAISED', 'WHATSAPP', 'CUSTOMER']],
  send_credit_debit_note_whatsapp_to_customer: [['CREDIT_NOTE', 'WHATSAPP', 'CUSTOMER']],
  send_ledger_on_whatsapp: [['OUTSTANDING_STATEMENT', 'WHATSAPP', 'CUSTOMER']],
  // OTP
  customer_drs_otp_sms: [['DELIVERY_OTP', 'SMS', 'CUSTOMER']],
  send_customer_otp_whatsapp: [['DELIVERY_OTP', 'WHATSAPP', 'CUSTOMER']],
  send_customer_otp_email: [['DELIVERY_OTP', 'EMAIL', 'CUSTOMER']],
  send_consignee_otp_sms: [['DELIVERY_OTP', 'SMS', 'CONSIGNEE']],
  send_consignee_otp_whatsapp: [['DELIVERY_OTP', 'WHATSAPP', 'CONSIGNEE']],
  send_consignee_otp_email: [['DELIVERY_OTP', 'EMAIL', 'CONSIGNEE']],
  // Email
  send_pod_email: [['DELIVERED', 'EMAIL', 'CUSTOMER']],
  customer_delivery_email: [['DELIVERED', 'EMAIL', 'CUSTOMER']],
  shipper_delivery_email: [['DELIVERED', 'EMAIL', 'SHIPPER']],
  consignee_delivery_email: [['DELIVERED', 'EMAIL', 'CONSIGNEE']],
  send_booking_docket: [['AWB_BOOKED', 'EMAIL', 'CUSTOMER']],
  shipper_booking_email: [['AWB_BOOKED', 'EMAIL', 'SHIPPER']],
  consignee_booking_email: [['AWB_BOOKED', 'EMAIL', 'CONSIGNEE']],
  customer_booking_email_with_attachment: [['AWB_DOCUMENTS', 'EMAIL', 'CUSTOMER']],
  shipper_booking_with_attachment_email: [['AWB_DOCUMENTS', 'EMAIL', 'SHIPPER']],
  consignee_booking_email_with_attachment: [['AWB_DOCUMENTS', 'EMAIL', 'CONSIGNEE']],
  customer_docket_pdf_email: [['AWB_DOCUMENTS', 'EMAIL', 'CUSTOMER']],
  shipper_docket_pdf_email: [['AWB_DOCUMENTS', 'EMAIL', 'SHIPPER']],
  consignee_docket_pdf_email: [['AWB_DOCUMENTS', 'EMAIL', 'CONSIGNEE']],
  send_booking_daily: [['DAILY_BOOKINGS', 'EMAIL', 'CUSTOMER']],
  send_booking_email_daily_product_format: [['DAILY_BOOKINGS', 'EMAIL', 'CUSTOMER']],
  send_booking_email_daily_with_pdf: [['DAILY_BOOKINGS', 'EMAIL', 'CUSTOMER']],
  send_wt_change_docket: [['WEIGHT_CHANGED', 'EMAIL', 'CUSTOMER']],
  send_wt_change_daily: [['DAILY_WEIGHT_CHANGES', 'EMAIL', 'CUSTOMER']],
  send_wt_change_twice_daily: [['DAILY_WEIGHT_CHANGES', 'EMAIL', 'CUSTOMER']],
  send_outstanding_email: [['OUTSTANDING_STATEMENT', 'EMAIL', 'CUSTOMER']],
  send_awbwise_ledger_email: [['OUTSTANDING_STATEMENT', 'EMAIL', 'CUSTOMER']],
  send_invoice_email: [['INVOICE_RAISED', 'EMAIL', 'CUSTOMER']],
  send_receipt_email: [['PAYMENT_RECEIVED', 'EMAIL', 'CUSTOMER']],
  customer_send_auto_mis_email: [['MIS_REPORT', 'EMAIL', 'CUSTOMER']],
  tracking_email_sent_per_import_to_customer: [['TRACKING_UPDATE', 'EMAIL', 'CUSTOMER']],
  customer_pickup_email: [['PICKUP_REQUESTED', 'EMAIL', 'CUSTOMER']],
  shipper_pickup_email: [['PICKUP_REQUESTED', 'EMAIL', 'SHIPPER']],
  consignee_pickup_email: [['PICKUP_REQUESTED', 'EMAIL', 'CONSIGNEE']],
  customer_pickup_cancel_email: [['PICKUP_CANCELLED', 'EMAIL', 'CUSTOMER']],
  customer_pickup_sheet_email: [['PICKUP_ASSIGNED', 'EMAIL', 'CUSTOMER']],
  shipper_pickup_sheet_email: [['PICKUP_ASSIGNED', 'EMAIL', 'SHIPPER']],
  consignee_pickup_sheet_email: [['PICKUP_ASSIGNED', 'EMAIL', 'CONSIGNEE']],
  extra_charge_email: [['EXTRA_CHARGES', 'EMAIL', 'CUSTOMER']],
  customer_aging_due_email: [['AGING_DUE', 'EMAIL', 'CUSTOMER']],
  send_docket_pickup_customer: [['PICKED_UP', 'EMAIL', 'CUSTOMER']],
  send_docket_pickup_shipper: [['PICKED_UP', 'EMAIL', 'SHIPPER']],
  send_docket_pickup_consignee: [['PICKED_UP', 'EMAIL', 'CONSIGNEE']],
  send_label_creation_email_to_customer: [['LABEL_CREATED', 'EMAIL', 'CUSTOMER']],
  send_label_creation_email_to_shipper: [['LABEL_CREATED', 'EMAIL', 'SHIPPER']],
  send_label_creation_email_to_consignee: [['LABEL_CREATED', 'EMAIL', 'CONSIGNEE']],
  send_email_kyc_not_update_consignee: [['KYC_PENDING', 'EMAIL', 'CONSIGNEE']],
  send_email_kyc_not_update_customer: [['KYC_PENDING', 'EMAIL', 'CUSTOMER']],
  send_inward_scanning_hawb_email_to_customer: [['IN_SCANNED', 'EMAIL', 'CUSTOMER']],
  send_insacan_email_to_customer: [['IN_SCANNED', 'EMAIL', 'CUSTOMER']],
  send_forwarding_no_change_email_to_customer: [['FORWARDING_NO_CHANGED', 'EMAIL', 'CUSTOMER']],
  send_forwarding_no_change_email_to_shipper: [['FORWARDING_NO_CHANGED', 'EMAIL', 'SHIPPER']],
  send_auto_void_email_to_customer: [['AWB_VOID', 'EMAIL', 'CUSTOMER']],
  send_void_email_to_customer: [['AWB_VOID', 'EMAIL', 'CUSTOMER']],
  awb_comment_email_sent_to_customer: [['AWB_COMMENT', 'EMAIL', 'CUSTOMER']],
  send_yesterday_inscan_email: [['DAILY_INSCAN', 'EMAIL', 'CUSTOMER']],
  customer_send_auto_inventory_email: [['INVENTORY', 'EMAIL', 'CUSTOMER']],
};

/** Every channel / recipient pair some switch can send, so each has a template. */
export const SWITCHED_COMBOS: Rule[] = [...new Map(Object.values(NOTIFY_SWITCHES).flat().map((r) => [r.join('|'), r])).values()];

const governing = new Map<string, string[]>();
for (const [key, rules] of Object.entries(NOTIFY_SWITCHES)) for (const r of rules) governing.set(r.join('|'), [...(governing.get(r.join('|')) ?? []), key]);

/** Switches that decide this alert, or [] when none does. */
export const switchesFor = (event: string, channel: string, recipient: string) => governing.get(`${event}|${channel}|${recipient}`) ?? [];

export const switchesSaved = (settings: unknown) => !!settings && typeof settings === 'object' && typeof (settings as Record<string, unknown>).switches === 'object' && (settings as Record<string, unknown>).switches !== null;

export const swOn = (settings: unknown, key: string) => switchesSaved(settings) && (settings as { switches: Record<string, unknown> }).switches[key] === true;

/**
 * Switches version. Up to version 1 the "... applicable" switches (GST, FSC) were
 * only stored, so customers saved then still get GST / FSC until their switches
 * are saved again (the form shows those two ticked for them).
 */
export const SWITCHES_REV = 2;
export const APPLIES_SWITCHES = ['is_gst_apply', 'is_fsc_apply'] as const;
export const switchesRev = (settings: unknown) => (switchesSaved(settings) ? Number((settings as { switches: Record<string, unknown> }).switches._rev ?? 1) || 1 : 0);
/** "Applicable" switch: on unless this customer's current switches turn it off. */
export const applies = (settings: unknown, key: string) => switchesRev(settings) < SWITCHES_REV || swOn(settings, key);
/** Service switches that say something "applies" / "shows" (same rule as the customer's). */
export const SERVICE_APPLIES_SWITCHES = ['is_gst_apply', 'show_service_field_from_portal', 'show_in_rate_cal_rate_api'] as const;
/** Vendor switches that say something "applies". */
export const VENDOR_APPLIES_SWITCHES = ['is_gst_apply'] as const;

/**
 * null: no switch decides it (use the template's own on / off).
 * true / false: the customer's switches decide.
 */
export function switchDecision(settings: unknown, event: string, channel: string, recipient: string): boolean | null {
  const keys = switchesFor(event, channel, recipient);
  if (!keys.length || !switchesSaved(settings)) return null;
  return keys.some((k) => swOn(settings, k));
}


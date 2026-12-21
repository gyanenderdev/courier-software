/**
 * What each switch does today. A switch listed here is enforced; one that is
 * not listed is only stored (shown as "not active yet" on the forms).
 */
import { NOTIFY_SWITCHES } from '../notifications/switch-map';
import { EVENTS } from '../notifications/templates';

const who = { CUSTOMER: 'customer', SHIPPER: 'shipper / pickup contact', CONSIGNEE: 'consignee' } as const;
const channel = { EMAIL: 'email', SMS: 'SMS', WHATSAPP: 'WhatsApp' } as const;

const notify: Record<string, string> = Object.fromEntries(
  Object.entries(NOTIFY_SWITCHES)
    .filter(([, rules]) => rules.length)
    .map(([k, rules]) => [k, rules.map(([e, c, r]) => `Sends "${EVENTS[e].label}" by ${channel[c]} to the ${who[r]}`).join('; ')]),
);

export const SWITCH_STATUS: Record<'customer' | 'service' | 'vendor', Record<string, string>> = {
  customer: {
    ...notify,
    send_booking_email_daily_product_format: 'Daily booking email grouped by product',
    send_booking_email_daily_with_pdf: 'Daily booking email with an AWB PDF link per AWB',
    send_wt_change_twice_daily: 'Weight change email at 1 PM and 7 PM',
    send_awbwise_ledger_email: 'Outstanding email carries a ledger (CSV) link',
    send_ledger_on_whatsapp: 'Outstanding WhatsApp carries a ledger (CSV) link',
    send_pod_email: 'Delivered email to the customer, with the POD link',
    customer_auto_mis_project_wise: 'Auto MIS email split by project code',
    customer_auto_mis_void_docket: 'Auto MIS email of cancelled (void) AWBs',
    customer_auto_mis_hold_docket: 'Auto MIS email of AWBs on hold',
    automatic_docket_pdf_email: 'AWB PDF email goes by itself at booking (to the people ticked under AWB PDF email)',
    manual_docket_pdf_email: 'Shows "Email AWB PDF" on the AWB page',
    show_reference_no_in_booking_email: 'Booking alerts show the reference no.',
    extra_charge_email: 'Email when extra charges are added (and charges at booking)',
    dont_send_default_charge_mail: 'Leaves charges added at booking out of the extra charge email',
    do_not_send_hold_awb_email_to_customer: 'No email to the customer when an AWB goes on hold',
    dont_send_email_after_misc_receipt_creation: 'No receipt email for an on-account (misc) receipt',
    dont_send_misc_include_email_to_customer_daily: 'Outstanding email leaves out the on-account receipts line',
    show_amount_in_docket_pdf1_attachment: 'AWB PDF link shows the charges',
    show_all_amount_in_pdf_1: 'AWB PDF link shows the charges',
    hide_all_amount_in_pdf_1: 'AWB PDF link hides all charges (wins over "show")',
    verify_delivery_otp: 'Delivery needs the OTP the receiver got (field app and DRS)',
    // enforced before this update
    dont_allow_po_number_in_docket_entry_page: 'AWB cannot be booked without a PO number',
    is_awb_auto_generate: 'AWB no. made from the customer prefix',
    do_not_allow_unhold: 'Only an admin can release this customer\'s holds',
    dont_show_it_in_unbilled_or_outstanding: 'Left out of unbilled and outstanding reports',
    dont_show_this_customer_in_outstanding_report: 'Left out of the outstanding report',
  },
  service: {
    mandate_hs_code_for_this_service: 'Every item needs an HS code',
    mandate_10_digits_hs_code_for_this_service: 'Every item needs a 10-digit HS code',
    copy_awb_on_forwording_no_awb_entry: 'Forwarding no. = AWB no. on booking',
    hide_this_service_in_portal: 'Not offered on the customer portal',
  },
  vendor: {},
};

export const switchStatus = (kind: keyof typeof SWITCH_STATUS, key: string) => SWITCH_STATUS[kind][key] ?? null;

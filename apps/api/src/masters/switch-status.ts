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
    // booking / billing
    is_gst_apply: 'Off: no GST on this customer\'s invoices',
    is_lut_apply: 'Invoices under LUT (SEZ / export), no GST',
    sez_igst: 'Invoices to SEZ with IGST (never CGST + SGST)',
    reverse_charge_mechanism_gst: 'Invoices show GST on reverse charge; GST not added to the total',
    dont_round_invoice_total: 'Invoice total not rounded to the rupee',
    display_custom_billing_details_in_invoice: 'Invoice PDF shows the place of supply from the form',
    hide_freight_in_invoice_pdf: 'Invoice PDF hides the freight column',
    hide_ref_in_invoice_pdf: 'Invoice PDF hides the reference no.',
    show_forwarding_no_instead_of_reference_no_in_invoice_pdf: 'Invoice PDF shows the forwarding no. instead of the reference no.',
    is_fsc_apply: 'Off: no fuel surcharge on this customer\'s AWBs',
    disable_fsc_other_charge: 'Fuel surcharge on freight only, not on other charges',
    calculate_billing_on_actual_weight: 'Billed on actual weight (volumetric ignored)',
    cust_parcel_wise_discounted_wt: 'Chargeable weight worked out parcel by parcel',
    dont_round_line_item_wt: 'Parcel weights not rounded (line-wise)',
    dont_round_chargeable_wt_total: 'Total chargeable weight not rounded',
    add_docket_credit_breached: 'Booking allowed over the credit limit',
    auto_admin_hold_on_credit_limit_breach: 'Over the credit limit: AWB booked on admin hold',
    dont_allow_booking_if_credit_limit_breached_cust: 'Over the credit limit: booking refused (wins over the other two)',
    check_credit_limit_while_inscan: 'Over the credit limit: hub in-scan refused',
    create_auto_invoice: 'Invoices raised by themselves on the billing cycle',
    enable_edited_awb_no: 'Shows "Change AWB no." on the AWB page (before carrier booking, bag or invoice)',
    hide_label_print_in_awb_entry: 'Hides label print on the AWB page and the portal',
    ignore_all_setting_and_allow_cust_to_print_label: 'Customer can always print the label (wins over hide switches)',
    validate_free_form_invoice: 'Item pieces are never checked against AWB pieces (nothing to switch off)',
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
    check_max_shipment_in_docket: 'Declared value above the max shipment value is refused',
    csb_v_ignore_val: 'CSB V AWBs skip the weight, dims, value and pieces limits',
    is_house_mandatory: 'Consignee address needs a house / building number',
    do_not_check_eway_bill_validations: 'No e-way bill needed at booking',
    do_not_allow_to_create_manifest: 'AWBs cannot be bagged / manifested',
    chg_wt_per_item: 'Sales chargeable weight worked out per parcel',
    round_off_chg_wt: 'Sales: each parcel rounded up to 1 kg',
    half_round_off_chg_wt: 'Sales: each parcel rounded up to 0.5 kg',
    chg_wt_per_item_pur: 'Purchase chargeable weight worked out per parcel',
    round_off_chg_wt_pur: 'Purchase: each parcel rounded up to 1 kg',
    half_round_off_chg_wt_pur: 'Purchase: each parcel rounded up to 0.5 kg',
    parcel_wise_discounted_ch_wt: 'Sales chargeable weight (with volumetric discount) per parcel',
    parcel_wise_discounted_ch_wt_purchase: 'Purchase chargeable weight (with volumetric discount) per parcel',
    calculate_freight_parcel_wise: 'Freight priced parcel by parcel',
    calculate_freight_avg_wt: 'Freight priced on the average parcel weight x parcels',
    roundup_vol_wt_to_three_decimal: 'Volumetric weight rounded up to 3 decimals',
    hide_label_print_option_portal: 'No label print on the customer portal',
    hide_label_pdf_portal: 'No label PDF on the customer portal',
  },
  vendor: {
    csb_v_ignore_val: 'CSB V AWBs skip the service weight, dims, value and pieces limits',
    do_not_check_eway_bill_validations: 'No e-way bill needed at booking',
    calculate_freight_avg_wt: 'Purchase freight on the average parcel weight x parcels',
    roundup_vol_wt_to_three_decimal: 'Purchase volumetric weight rounded up to 3 decimals',
    hide_label_print_option_portal: 'No label print on the customer portal',
    hide_label_pdf_portal: 'No label PDF on the customer portal',
  },
};

export const switchStatus = (kind: keyof typeof SWITCH_STATUS, key: string) => SWITCH_STATUS[kind][key] ?? null;

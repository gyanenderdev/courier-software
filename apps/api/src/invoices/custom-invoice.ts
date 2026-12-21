/**
 * ITD "Custom Invoice" (custom_invoice/add): invoice print layouts. A layout picks the AWB
 * columns (in order, with widths), the charge columns, and which company / customer
 * details and totals are printed. Kept as MasterRecord rows of type "custom-invoice".
 * A customer uses the layout named in its options (Customer form > Options > Custom invoice),
 * else the layout marked "system default", else the built-in invoice.
 */
import { BadRequestException, Controller, Get, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit, auditChange } from '../common/audit';
import { ZodBody } from '../common/zod';
import { customerSection } from '../masters/party-settings';
import { PrismaService } from '../prisma/prisma.service';

export const TYPE = 'custom-invoice';

/** AWB columns, ITD keys and labels (width_column[...]). */
export const CI_COLUMNS = [
  ['sr_no', 'Sr. No.'], ['destination', 'Destination Code'], ['product', 'Product'], ['weight', 'Weight'], ['booking_date', 'Booking Date'], ['booking_time', 'Booking Time'],
  ['awb_no', 'AWB No.'], ['ref_no', 'Ref No.'], ['shipper_name', 'Shipper Name'], ['consignee_name', 'Consignee Name'], ['service', 'Service'], ['receiver_name', 'Receiver Name'],
  ['vendor', 'Vendor'], ['delivery_date', 'Delivery Date'], ['delivery_time', 'Delivery Time'], ['discount', 'Discount'], ['pcs', 'PCS'], ['invoice_remarks', 'Invoice Remarks'],
  ['shipment_invoice_no', 'Shipment Invoice No.'], ['origin_code', 'Origin Code'], ['remark', 'Remark'], ['actual_wt', 'Actual Wt.'], ['volume_wt', 'Volumetric Wt.'], ['sac_code', 'SAC Code'],
  ['destination_name', 'Destination Name'], ['origin_name', 'Origin Name'], ['mode_name', 'Mode Name'], ['rate_per_kg', 'Rate per KG.'], ['forwarding_no', 'Forwarding No'], ['forwarding_no_2', 'Forwarding No 2'],
  ['awb_total', 'AWB Total'], ['igm_no', 'IGM No'], ['igm_date', 'IGM Date'], ['assessable_value', 'Assessable Value'], ['be_sb_no', 'B.E./S.B. No.'], ['be_sb_date', 'B.E./S.B. Date'],
  ['content', 'Content'], ['consignee_company_name', 'Consignee Company Name'], ['total_other_charge', 'Total Other Charge'], ['shipper_company_name', 'Shipper Company Name'], ['indent_no', 'Indent No.'],
  ['sample_order_no', 'Sample Order No.'], ['department', 'Department'], ['destination_zone', 'Destination Zone'], ['origin_zone', 'Origin Zone'], ['msme_number', 'MSME Number'], ['shipment_value', 'Shipment Value'],
  ['destination_address', 'Destination Address'], ['box_weight', 'Box Weight'], ['dimensions', 'Dimensions'], ['no_of_bags', 'No. of Bags'], ['flight_no', 'Flight No.'], ['airline_name', 'Airline Name'],
  ['ori_hub_name', 'Origin Hub Name'], ['dest_hub_name', 'Destination Hub Name'], ['dest_state', 'Destination State'], ['total_awb', 'Total AWB'], ['total_bags', 'Total Bags'], ['master_awb_no', 'MAWB No'],
  ['master_no', 'Master No.'], ['vehicle_no', 'Vehicle No'], ['inscan_date', 'Inscan Date'], ['ch_weight', 'Chargeable Weight'], ['consignee_city_name', 'Consignee City Name'],
  // money columns that are not in ITD's list but every invoice needs
  ['freight', 'Freight'], ['fsc', 'FSC'], ['taxable', 'Taxable'],
] as const;
export const CI_COMPANY = [
  ['dis_company_name', 'Display company name'], ['dis_company_address', 'Display company address'], ['dis_company_email', 'Display company email'], ['dis_bank_detail', 'Display bank details'],
  ['show_iban_in_bank', 'Show IBAN in bank details'], ['show_upi_in_bank', 'Show UPI in bank details'], ['show_ifsc_in_bank', 'Show IFSC in bank details'], ['show_sort_code_in_bank', 'Show sort code in bank details'],
  ['show_swift_id_in_bank', 'Show SWIFT ID in bank details'], ['dis_pan_detail', 'Display PAN details'], ['dis_cin_number', 'Display CIN number'], ['dis_company_logo', 'Display company logo'],
  ['dis_company_gst', 'Display company GST number'], ['dis_state_no', 'Display state number'], ['dis_sac_code', 'Display SAC code'], ['dis_digital_sign', 'Display digital signature'],
  ['dis_company_stamp', 'Display company stamp'], ['dis_company_telephone', 'Display company telephone no.'], ['dis_company_website', 'Display company website'],
  ['show_company_name_above_stamp', 'Show company name above stamp'], ['show_msme_no_in_footer', 'Show MSME no. in footer'], ['show_msme_logo', 'Show MSME logo'], ['increase_logo_size', 'Increase logo size'],
  ['show_company_lut_number', 'Show company LUT number'], ['dis_company_address_bank', 'Display company address below bank'],
] as const;
export const CI_OPTIONS = [
  ['dis_sac_tax_breakup', 'Display SAC code wise tax breakup'], ['dis_fsc_docket_wise', 'Show FSC docket wise'], ['dis_docket_charge', 'Show docket wise charges'], ['dis_awb_total', 'Display AWB total'],
  ['dis_total_dis', 'Display total discount'], ['dis_igst_total', 'Display IGST in total'], ['dis_cgst_total', 'Display CGST in total'], ['dis_sgst_total', 'Display SGST in total'], ['dis_gst_per', 'Display GST percentage'],
  ['dis_supply_place', 'Display supply place'], ['dis_company_name_header', 'Display company details before header'], ['dis_non_tax_amt', 'Display non-taxable amount'], ['dis_taxa_amt', 'Display taxable amount'],
  ['dis_fsc_total', 'Display total FSC'], ['dis_other_total', 'Display other charges total'], ['dis_invoice_suffix', 'Display invoice number suffix'], ['dis_sac_other', 'Display SAC code for other charges'],
  ['dis_customer_note', 'Display note for customer'], ['dis_freight_total', 'Display total freight amount'], ['hide_dom_int_awb', "Hide international / domestic AWB's header"], ['dis_summary', 'Display summary in invoice'],
  ['dis_freight_bef_charge', 'Display freight before charge columns'], ['hide_freight_word', 'Hide freight word'], ['show_consignee_address_if_there_is_only_one_docket', 'Show consignee address if there is only one docket'],
  ['show_upi_id', 'Show UPI ID'], ['show_currency_in_grand_total', 'Show currency in grand total'], ['display_vat_in_total', 'Display VAT in total'], ['show_hsn_in_place_of_sac', 'Show HSN in place of SAC code'],
  ['replace_invoice_with_ledger', 'Replace invoice with ledger'], ['remove_net_charges', 'Remove net charges'], ['display_round_off', 'Display round off amount'], ['display_fsc_percentage', 'Display FSC percentage in invoice PDF'],
  ['show_header_on_page_1', 'Show invoice header only on page 1'], ['show_sub_total_awbwise', 'Show sub total AWB-wise'], ['show_other_charge_break_up', 'Show other charges break up'], ['show_charge_sac_code_break_up', 'Show charge SAC code break up'],
  ['show_freight_before_discount', 'Show freight before discount'], ['show_customer_lut_no', 'Show customer LUT no.'], ['show_receiver_signature', 'Show receiver signature'], ['enable_ftl_in_invoice', 'Enable FTL in invoice'],
  ['enable_currency_invoice', 'Show currency symbol'], ['show_upi_image', 'Show UPI image'], ['rename_awb_as_mawb', 'Rename AWB as MAWB'], ['rename_frieght_to_agency_for_mawb_only', 'Rename freight to agency for MAWB only'],
  ['dis_sac_other2', 'Display SAC code for other charges 2'], ['show_grand_total_in_columns', 'Show grand total in columns'], ['detail_sac_code_wise_breackup_invoice_pdf', 'Detail SAC code wise breakup in invoice PDF'],
  ['show_master_awb_number_wise_awbs_in_invoice', 'Show master AWB number wise AWBs in invoice'], ['hide_total_chargeable_wt_and_no_of_pcs', 'Hide total chargeable wt and no. of PCS'], ['hide_invoice_header', 'Hide invoice header'],
  ['show_grand_total', 'Show grand total'], ['show_customer_code', 'Show customer code'], ['show_subtotal_before_remarks', 'Show subtotal before remarks'], ['show_invoice_currency_in_invoice_pdf', 'Show invoice currency in invoice PDF'],
] as const;
export const CI_CUSTOMER = [
  ['dis_customer_gst', 'Display customer GST no.'], ['dis_customer_tax', 'Display customer tax option'], ['dis_contact_name', 'Display contact person name in invoice'],
  ['dis_pan_number', 'Display PAN number'], ['dis_customer_lut_number', 'Display customer LUT number'],
] as const;

const keysOf = (l: readonly (readonly [string, string])[]) => l.map((x) => x[0]) as [string, ...string[]];
const flags = (l: readonly (readonly [string, string])[]) => z.array(z.string()).max(100).default([]).transform((a) => [...new Set(a)].filter((k) => keysOf(l).includes(k)));

export const CustomInvoiceSchema = z.object({
  code: z.string().trim().min(1).max(20).transform((s) => s.toUpperCase()),
  name: z.string().trim().min(1).max(120), // ITD "Invoice header"
  description: z.string().trim().max(500).optional(),
  prefix: z.string().trim().max(20).optional(),
  suffix: z.string().trim().max(20).optional(),
  isSystemDefault: z.boolean().default(false),
  isNtd: z.boolean().default(false),
  isVat: z.boolean().default(false),
  companyNameColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Colour like #1e4fa8').optional(),
  paymentInfo: z.string().trim().max(1000).optional(),
  active: z.boolean().default(true),
  columns: z.array(z.object({ key: z.enum(keysOf(CI_COLUMNS)), width: z.coerce.number().int().min(10).max(600).default(80) })).min(1, 'Pick at least one column').max(80)
    .refine((a) => new Set(a.map((c) => c.key)).size === a.length, 'A column is picked twice'),
  charges: z.array(z.object({ code: z.string().trim().min(1).max(20).transform((s) => s.toUpperCase()), width: z.coerce.number().int().min(10).max(600).default(80) })).max(60).default([]),
  company: flags(CI_COMPANY),
  options: flags(CI_OPTIONS),
  customer: flags(CI_CUSTOMER),
});
export type CustomInvoice = z.infer<typeof CustomInvoiceSchema>;

const fromRecord = (r: { id: string; code: string | null; name: string; active: boolean; data: unknown }) => ({ id: r.id, ...(r.data as object), code: r.code, name: r.name, active: r.active }) as CustomInvoice & { id: string };

/** The layout an invoice of this customer prints with (null = built-in layout). */
export async function layoutFor(prisma: PrismaService, customerSettings: unknown, code?: string) {
  const wanted = code ?? (customerSection(customerSettings, 'options') as { customInvoice?: string }).customInvoice;
  if (wanted) {
    const r = await prisma.masterRecord.findFirst({ where: { type: TYPE, code: wanted.toUpperCase(), active: true } });
    if (r) return fromRecord(r);
    if (code) throw new BadRequestException(`Custom invoice ${code} not found`);
  }
  const rows = await prisma.masterRecord.findMany({ where: { type: TYPE, active: true } });
  const def = rows.find((r) => (r.data as { isSystemDefault?: boolean }).isSystemDefault);
  return def ? fromRecord(def) : null;
}

@Controller('custom-invoices')
export class CustomInvoicesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('catalog')
  @RequirePermission('invoice:view')
  catalog() {
    const shape = (l: readonly (readonly [string, string])[]) => l.map(([key, label]) => ({ key, label }));
    return { columns: shape(CI_COLUMNS), company: shape(CI_COMPANY), options: shape(CI_OPTIONS), customer: shape(CI_CUSTOMER) };
  }

  @Get()
  @RequirePermission('invoice:view')
  async list() {
    return (await this.prisma.masterRecord.findMany({ where: { type: TYPE }, orderBy: { code: 'asc' } })).map(fromRecord);
  }

  @Get(':id')
  @RequirePermission('invoice:view')
  async get(@Param('id') id: string) {
    const r = await this.prisma.masterRecord.findFirst({ where: { type: TYPE, OR: [{ id }, { code: id.toUpperCase() }] } });
    if (!r) throw new NotFoundException('Custom invoice not found');
    return fromRecord(r);
  }

  @Post()
  @RequirePermission('invoice:update')
  create(@ZodBody(CustomInvoiceSchema) b: CustomInvoice, @CurrentUser() u: AuthUser) {
    return this.save(null, b, u);
  }

  @Put(':id')
  @RequirePermission('invoice:update')
  async update(@Param('id') id: string, @ZodBody(CustomInvoiceSchema) b: CustomInvoice, @CurrentUser() u: AuthUser) {
    return this.save((await this.get(id)).id, b, u);
  }

  private async save(id: string | null, b: CustomInvoice, u: AuthUser) {
    const { code, name, active, ...data } = b;
    const old = id ? await this.prisma.masterRecord.findUnique({ where: { id } }) : null;
    const dup = await this.prisma.masterRecord.findFirst({ where: { type: TYPE, code, NOT: id ? { id } : undefined } });
    if (dup) throw new BadRequestException(`Custom invoice ${code} already exists`);
    const rec = await this.prisma.$transaction(async (tx) => {
      // only one system default
      if (b.isSystemDefault) {
        for (const r of await tx.masterRecord.findMany({ where: { type: TYPE, NOT: id ? { id } : undefined } })) {
          if ((r.data as { isSystemDefault?: boolean }).isSystemDefault) await tx.masterRecord.update({ where: { id: r.id }, data: { data: { ...(r.data as object), isSystemDefault: false } } });
        }
      }
      const row = { type: TYPE, code, name, active, data: data as object };
      return id ? tx.masterRecord.update({ where: { id }, data: row }) : tx.masterRecord.create({ data: { ...row, createdById: u.id } });
    });
    if (old) await auditChange(this.prisma, u.id, 'custom-invoice', rec.id, { code: old.code, name: old.name, active: old.active, data: old.data }, { code: rec.code, name: rec.name, active: rec.active, data: rec.data });
    else await audit(this.prisma, u.id, 'custom-invoice', rec.id, 'create', { created: { code: rec.code, name: rec.name } });
    return fromRecord(rec);
  }
}

// ---------------------------------------------------------------- print

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const num = (v: unknown) => Number(v ?? 0);
const money = (v: unknown) => num(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const d10 = (v: unknown) => (v ? new Date(v as string).toISOString().slice(0, 10) : '');
const t5 = (v: unknown) => (v ? new Date(new Date(v as string).getTime() + 330 * 60_000).toISOString().slice(11, 16) : '');
const MONEY = new Set(['discount', 'rate_per_kg', 'awb_total', 'total_other_charge', 'shipment_value', 'assessable_value', 'freight', 'fsc', 'taxable']);

type Ship = Record<string, any>;
/** Value of one ITD column for one AWB. */
export function cell(key: string, s: Ship, i: number, sac: string): string | number {
  const x = (s.bookingExtra ?? {}) as Record<string, any>;
  const sh = (s.shipper ?? {}) as Record<string, any>;
  const co = (s.consignee ?? {}) as Record<string, any>;
  const chg = num(s.chargeableWeight);
  switch (key) {
    case 'sr_no': return i + 1;
    case 'destination': return s.destCountry ?? '';
    case 'product': return s.productCode ?? s.docType ?? '';
    case 'weight': case 'ch_weight': return chg;
    case 'booking_date': return d10(s.bookingDate);
    case 'booking_time': return t5(s.bookingDate);
    case 'awb_no': return s.awbNo;
    case 'ref_no': return s.referenceNo ?? '';
    case 'shipper_name': return sh.name ?? '';
    case 'consignee_name': return co.name ?? '';
    case 'shipper_company_name': return sh.company ?? '';
    case 'consignee_company_name': return co.company ?? '';
    case 'service': return s.service?.code ?? '';
    case 'mode_name': return s.service?.mode ?? '';
    case 'vendor': return s.service?.vendor?.code ?? '';
    case 'receiver_name': return s.receiverName ?? '';
    case 'delivery_date': return d10(s.deliveredAt);
    case 'delivery_time': return t5(s.deliveredAt);
    case 'inscan_date': return d10(s.inScannedAt);
    case 'discount': return num(s.discount);
    case 'pcs': return s.pieces;
    case 'invoice_remarks': return [x.invoiceRemark1, x.invoiceRemark2, x.invoiceRemark3, x.invoiceRemark4].filter(Boolean).join(', ');
    case 'shipment_invoice_no': return s.commercialInvoiceNo ?? '';
    case 'origin_code': return s.hub?.code ?? s.originCountry ?? '';
    case 'origin_name': case 'ori_hub_name': return s.hub?.name ?? '';
    case 'remark': return s.remarks ?? '';
    case 'actual_wt': case 'box_weight': return num(s.actualWeight);
    case 'volume_wt': return num(s.volumetricWeight);
    case 'sac_code': return sac;
    case 'destination_name': case 'consignee_city_name': return s.destCity ?? co.city ?? '';
    case 'dest_state': return co.state ?? '';
    case 'destination_address': return [co.line1, co.line2, co.city, co.pincode].filter(Boolean).join(', ');
    case 'rate_per_kg': return chg ? Math.round((num(s.freight) / chg) * 100) / 100 : 0;
    case 'forwarding_no': return s.forwardingNo ?? '';
    case 'forwarding_no_2': return s.forwardingNo2 ?? '';
    case 'master_awb_no': return s.mawbNo ?? '';
    case 'awb_total': return Math.round((num(s.taxableAmount) + num(s.nonTaxableAmount)) * 100) / 100;
    case 'total_other_charge': return num(s.otherCharges);
    case 'shipment_value': return num(s.declaredValue);
    case 'content': return s.contents ?? '';
    case 'igm_no': return x.igmNo ?? '';
    case 'igm_date': return x.igmDate ?? '';
    case 'be_sb_no': return x.beSbNo ?? '';
    case 'be_sb_date': return x.beSbDate ?? '';
    case 'assessable_value': return x.assessableValue ?? '';
    case 'indent_no': return x.indentNo ?? '';
    case 'sample_order_no': return x.sampleOrderNo ?? '';
    case 'department': return x.department ?? '';
    case 'no_of_bags': case 'total_bags': return x.totalBags ?? '';
    case 'total_awb': return x.totalAwb ?? '';
    case 'flight_no': return x.flightNo ?? '';
    case 'airline_name': return x.airline ?? '';
    case 'vehicle_no': return x.vehicleNo ?? '';
    case 'dest_hub_name': return s.destHubName ?? '';
    case 'destination_zone': return s.rateBreakup?.sale?.zone ?? '';
    case 'origin_zone': return '';
    case 'msme_number': return '';
    case 'master_no': return s.manifestNo ?? '';
    case 'dimensions': return (s.boxes ?? []).map((b: any) => `${num(b.length)}x${num(b.breadth)}x${num(b.height)}${b.count > 1 ? `x${b.count}` : ''}`).join(', ');
    case 'freight': return num(s.freight);
    case 'fsc': return num(s.fuelSurcharge);
    case 'taxable': return num(s.taxableAmount);
    default: return '';
  }
}

const chargeOf = (s: Ship, code: string) =>
  ((s.rateBreakup?.sale?.charges ?? []) as { code: string; amount: unknown }[]).filter((c) => c.code?.toUpperCase() === code).reduce((t, c) => t + num(c.amount), 0);

/** Invoice HTML in a custom layout. `irnHtml` is the e-invoice block (QR + IRN) when there is one. */
export function customInvoiceHtml(inv: any, layout: CustomInvoice, irnHtml = '') {
  const on = (k: string) => layout.company.includes(k) || layout.options.includes(k) || layout.customer.includes(k);
  const c = inv.company ?? {};
  const cu = inv.customer ?? {};
  const sac = c.sacCode ?? '996812';
  const mawb = on('rename_awb_as_mawb');
  const label = (k: string, l: string) => (mawb && k === 'awb_no' ? 'MAWB No.' : k === 'freight' && on('hide_freight_word') ? 'Amount' : k === 'sac_code' && on('show_hsn_in_place_of_sac') ? 'HSN Code' : l);
  const labels = Object.fromEntries(CI_COLUMNS) as Record<string, string>;
  let cols = layout.columns;
  if (on('show_grand_total_in_columns') && !cols.some((x) => x.key === 'awb_total')) cols = [...cols, { key: 'awb_total', width: 90 }];
  const head = cols.map((x) => `<th style="width:${x.width}px"${MONEY.has(x.key) ? ' class=r' : ''}>${esc(label(x.key, labels[x.key]))}</th>`).join('')
    + layout.charges.map((x) => `<th class=r style="width:${x.width}px">${esc(x.code)}</th>`).join('');
  const body = (inv.shipments as Ship[]).map((s, i) => `<tr>${cols.map((x) => {
    const v = cell(x.key, s, i, sac);
    return MONEY.has(x.key) ? `<td class=r>${v === '' ? '' : money(v)}</td>` : `<td>${esc(v)}</td>`;
  }).join('')}${layout.charges.map((x) => `<td class=r>${money(chargeOf(s, x.code))}</td>`).join('')}</tr>`).join('');
  const sum = (f: string) => (inv.shipments as Ship[]).reduce((t, s) => t + num(s[f]), 0);
  const cur = on('show_currency_in_grand_total') || on('enable_currency_invoice') ? '₹ ' : '';
  const gst = num(inv.gstRate);
  const total = num(inv.total);
  const rounded = Math.round(total);
  const lines: string[] = [];
  const line = (l: string, v: number) => lines.push(`<tr><td>${esc(l)}</td><td class=r>${money(v)}</td></tr>`);
  if (on('dis_freight_total')) line(on('hide_freight_word') ? 'Total amount' : 'Total freight', sum('freight'));
  if (on('dis_fsc_total')) line('Total FSC', sum('fuelSurcharge'));
  if (on('dis_other_total')) line('Other charges', sum('otherCharges'));
  if (on('show_other_charge_break_up')) for (const x of layout.charges) line(x.code, (inv.shipments as Ship[]).reduce((t, s) => t + chargeOf(s, x.code), 0));
  if (on('dis_total_dis')) line('Total discount', sum('discount'));
  if (on('dis_taxa_amt') || !layout.options.length) line('Taxable value', num(inv.taxableAmount));
  const pct = on('dis_gst_per') ? ` @ ${gst}%` : '';
  const half = on('dis_gst_per') ? ` @ ${gst / 2}%` : '';
  if (num(inv.igst) > 0) { if (on('dis_igst_total') || !layout.options.length) line(`IGST${pct}`, num(inv.igst)); }
  else {
    if (on('dis_cgst_total') || !layout.options.length) line(`CGST${half}`, num(inv.cgst));
    if (on('dis_sgst_total') || !layout.options.length) line(`SGST${half}`, num(inv.sgst));
  }
  if (on('dis_non_tax_amt') && num(inv.nonTaxableAmount) > 0) line('Non-taxable charges', num(inv.nonTaxableAmount));
  if (on('display_round_off') && rounded !== total) line('Round off', Math.round((rounded - total) * 100) / 100);
  const grand = on('display_round_off') ? rounded : total;
  const title = on('replace_invoice_with_ledger') ? 'Ledger' : layout.isVat ? 'VAT Invoice' : layout.isNtd ? 'Invoice' : 'Tax Invoice';
  const invNo = `${layout.prefix ?? ''}${inv.invoiceNo}${on('dis_invoice_suffix') && layout.suffix ? layout.suffix : ''}`;
  const companyBlock = [
    on('dis_company_name') ? `<h1 style="color:${layout.companyNameColor ?? '#111'}">${esc(c.name)}</h1>` : '',
    on('dis_company_address') ? `<div>${esc(c.address ?? '')}${c.city ? `, ${esc(c.city)}` : ''}${c.pincode ? ` ${esc(c.pincode)}` : ''}</div>` : '',
    [on('dis_company_gst') && c.gstin ? `GSTIN: ${esc(c.gstin)}` : '', on('dis_state_no') ? `State: ${esc(c.state)}${c.stateCode ? ` (${esc(c.stateCode)})` : ''}` : '', on('dis_pan_detail') && c.pan ? `PAN: ${esc(c.pan)}` : '', on('dis_cin_number') && c.cin ? `CIN: ${esc(c.cin)}` : ''].filter(Boolean).join(' · '),
    [on('dis_company_email') && c.email ? `Email: ${esc(c.email)}` : '', on('dis_company_telephone') && c.phone ? `Tel: ${esc(c.phone)}` : '', on('dis_company_website') && c.website ? esc(c.website) : ''].filter(Boolean).join(' · '),
  ].filter(Boolean).join('<br>');
  const custBlock = [
    `<b>Bill to</b>`, `${esc(cu.name)}${on('show_customer_code') ? ` (${esc(cu.code)})` : ''}`, `${esc(cu.address ?? '')} ${esc(cu.city ?? '')}`,
    on('dis_contact_name') && cu.contactPerson ? `Attn: ${esc(cu.contactPerson)}` : '',
    on('dis_customer_gst') ? `GSTIN: ${esc(cu.gstin ?? '-')}` : '', on('dis_pan_number') && cu.pan ? `PAN: ${esc(cu.pan)}` : '',
    (on('dis_customer_lut_number') || on('show_customer_lut_no')) && cu.lutNo ? `LUT: ${esc(cu.lutNo)}` : '',
    on('dis_supply_place') ? `Place of supply: ${esc(cu.state ?? '-')}` : '',
  ].filter(Boolean).join('<br>');
  const one = (inv.shipments as Ship[]).length === 1 && on('show_consignee_address_if_there_is_only_one_docket') ? (inv.shipments[0].consignee ?? {}) : null;
  const bank = on('dis_bank_detail') && c.bankName ? `<p><b>Bank details</b><br>${esc(c.bankName)} · A/c ${esc(c.bankAccNo)}${on('show_ifsc_in_bank') || !layout.company.some((k) => k.startsWith('show_') && k.endsWith('_in_bank')) ? ` · IFSC ${esc(c.bankIfsc)}` : ''}${on('dis_company_address_bank') && c.address ? `<br>${esc(c.address)}` : ''}</p>` : '';
  const totalsRow = on('hide_total_chargeable_wt_and_no_of_pcs') ? '' : `<p>Total PCS: ${sum('pieces')} · Total chargeable wt: ${Math.round(sum('chargeableWeight') * 1000) / 1000} kg</p>`;
  return `<!doctype html><html><head><meta charset=utf-8><title>${esc(invNo)}</title><style>
body{font:12px/1.4 system-ui,sans-serif;margin:24px;color:#111}h1{font-size:18px;margin:0}table{border-collapse:collapse;width:100%;margin-top:12px;table-layout:auto}
th,td{border:1px solid #bbb;padding:3px 5px;text-align:left;font-size:11px}th{background:#f2f2f2}.r{text-align:right}.grid{display:flex;justify-content:space-between;gap:24px;margin-top:12px}
.cancel{color:#b00;font-weight:700}.irn{font-size:11px;max-width:420px;word-break:break-all}.irn svg{width:110px;height:110px}@media print{body{margin:8mm}}</style></head><body>
${companyBlock}
${inv.status === 'CANCELLED' ? '<p class=cancel>CANCELLED</p>' : ''}
<div class=grid><div>${custBlock}</div>${one ? `<div><b>Consignee</b><br>${esc(one.name)}<br>${esc([one.line1, one.city, one.country].filter(Boolean).join(', '))}</div>` : ''}${irnHtml ? `<div class=irn>${irnHtml}</div>` : ''}
${on('hide_invoice_header') ? '' : `<div><b>${esc(layout.name || title)}</b><br>${esc(title)} no: ${esc(invNo)}<br>Date: ${d10(inv.invoiceDate)}<br>Period: ${d10(inv.periodFrom)} to ${d10(inv.periodTo)}${on('dis_sac_code') ? `<br>${on('show_hsn_in_place_of_sac') ? 'HSN' : 'SAC'}: ${esc(sac)}` : ''}${on('show_company_lut_number') && (c.customsSettings as any)?.lutNo ? `<br>LUT: ${esc((c.customsSettings as any).lutNo)}` : ''}</div>`}</div>
<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
${totalsRow}
<table style="width:40%;margin-left:auto">${lines.join('')}<tr><th>Grand total</th><th class=r>${cur}${money(grand)}</th></tr></table>
${on('dis_customer_note') && inv.note ? `<p><b>Note:</b> ${esc(inv.note)}</p>` : ''}
${layout.paymentInfo ? `<p>${esc(layout.paymentInfo).replace(/\n/g, '<br>')}</p>` : ''}
${bank}
${on('show_msme_no_in_footer') && (c.customsSettings as any)?.msmeNo ? `<p>MSME no.: ${esc((c.customsSettings as any).msmeNo)}</p>` : ''}
<div class=grid style="margin-top:40px">${on('show_receiver_signature') ? '<div>Receiver signature</div>' : '<div></div>'}<div style="text-align:right">${on('show_company_name_above_stamp') || on('dis_company_stamp') || !layout.company.length ? `For ${esc(c.name)}<br><br>` : ''}Authorised signatory</div></div>
</body></html>`;
}

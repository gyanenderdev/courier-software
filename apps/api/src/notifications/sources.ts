/**
 * Alert sources added for the customer switches: pickups, AWB changes (from
 * the edit history), labels, comments, notes, portal accounts, credit and
 * ageing, KYC and the daily / scheduled reports.
 */
import { customerExposure, invoiceOutstanding } from '../accounts/accounts.module';
import { money } from '../common/money';
import { docUrl } from '../common/doc-link';
import { PrismaService } from '../prisma/prisma.service';
import type { Prisma } from '../generated/prisma/client';
import { isEmail, render } from './render';
import { customerSection, switchOn } from '../masters/party-settings';
import { dueAt, previousIstDay, Schedule } from './schedule';
import { swOn, switchesSaved } from './switch-map';
import type { Happening } from './notifications.module';
import type { Channel } from './templates';

type Address = { name?: string; company?: string; phone?: string; email?: string; country?: string } | null;
export const customerSelect = { id: true, name: true, email: true, phone: true, settings: true, billingCompany: { select: { name: true } } } as const;
export const shipmentSelect = {
  id: true, awbNo: true, referenceNo: true, shipper: true, consignee: true, destCity: true, destCountry: true, originCountry: true, pieces: true, chargeableWeight: true, receiverName: true, status: true,
  forwardingNo: true, forwardingNo2: true, podPath: true, labelFormat: true, docType: true, paymentMode: true, otherCharges: true, projectCode: true, bookingDate: true,
  invoiceId: true, service: { select: { name: true, settings: true } }, customer: { select: customerSelect },
} as const;

const IST_OPTS = { timeZone: 'Asia/Kolkata' } as const;
export const istTime = (d: Date | null | undefined) => (d ? d.toLocaleString('en-IN', { ...IST_OPTS, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
export const istDate = (d: Date | null | undefined) => (d ? d.toLocaleDateString('en-IN', { ...IST_OPTS, day: '2-digit', month: 'short', year: 'numeric' }) : '');
const nice = (code: string) => code.charAt(0) + code.slice(1).toLowerCase().replace(/_/g, ' ');
/** A link, or '' when links cannot be made (no secret set). */
export const link = (ref: Parameters<typeof docUrl>[0]) => {
  try { return docUrl(ref); } catch { return ''; }
};
/** Switch on, or (when the customer never saved switches) the given default. */
const onOr = (settings: unknown, key: string, dflt: boolean) => (switchesSaved(settings) ? swOn(settings, key) : dflt);

/**
 * Service switch "Send VAT invoice email on POD upload": the delivered email carries
 * the AWB's invoice link (when it is billed).
 */
const invoiceLine = (s: any) => {
  if (s.status !== 'DELIVERED' || !s.invoiceId || !switchOn(s.service?.settings, 'send_vat_invoice_on_email_when_marked_delivered_from_mobile_app')) return '';
  const url = link({ k: 'invoice', i: s.invoiceId });
  return url ? `\n\nInvoice: ${url}` : '';
};

/** Placeholders shared by every AWB alert. */
export function shipmentVars(s: any, fallbackCompany: string, extra: Record<string, unknown> = {}) {
  const shipper = s.shipper as Address;
  const consignee = s.consignee as Address;
  const st = s.customer.settings;
  const web = (process.env.PUBLIC_WEB_URL ?? '').replace(/\/$/, '');
  const pod = s.podPath && onOr(st, 'send_pod_email', true) ? link({ k: 'pod', i: s.id }) : '';
  return {
    awbNo: s.awbNo, referenceNo: s.referenceNo ?? '',
    referenceLine: s.referenceNo && onOr(st, 'show_reference_no_in_booking_email', true) ? ` (ref ${s.referenceNo})` : '',
    customerName: s.customer.name, shipperName: shipper?.company || shipper?.name || s.customer.name, consigneeName: consignee?.name ?? '',
    destCity: s.destCity ?? '', destCountry: s.destCountry, service: s.service.name, pieces: s.pieces, weight: Number(s.chargeableWeight),
    status: nice(s.status), update: '', location: '', eventTime: '', receiverName: s.receiverName ?? '', forwardingNo: s.forwardingNo ?? '',
    trackUrl: web ? `${web}/track/${s.awbNo}` : s.awbNo,
    docUrl: link({ k: 'awb', i: s.id }),
    podUrl: (pod ? `\n\nPOD: ${pod}` : '') + invoiceLine(s),
    companyName: s.customer.billingCompany?.name ?? fallbackCompany,
    ...extra,
  };
}

export const shipmentHappening = (event: Happening['event'], key: string, s: any, company: string, extra: Record<string, unknown> = {}, more: Partial<Happening> = {}): Happening => ({
  event, key, shipmentId: s.id, customer: s.customer, shipper: s.shipper as Address, consignee: s.consignee as Address, vars: shipmentVars(s, company, extra), ...more,
});

type Ctx = { prisma: PrismaService; company: () => Promise<string> };

// ---------------------------------------------------------------- pickups

export async function fromPickups({ prisma, company }: Ctx, since: Date, until: Date): Promise<Happening[]> {
  const w = { gt: since, lte: until };
  const select = {
    id: true, pickupNo: true, pickupDate: true, timeSlot: true, contactName: true, phone: true, address: true, pieces: true, status: true, statusReason: true,
    customer: { select: customerSelect }, pickupSheet: { select: { sheetNo: true, assignedTo: { select: { name: true } } } },
    shipments: { select: { consignee: true }, take: 1 },
  } as const;
  const [created, changed] = await Promise.all([
    prisma.pickupRequest.findMany({ where: { createdAt: w }, select }),
    prisma.pickupRequest.findMany({ where: { updatedAt: w, status: { in: ['ASSIGNED', 'PICKED', 'CANCELLED'] } }, select }),
  ]);
  const fallback = await company();
  const one = (p: (typeof created)[number], event: Happening['event']): Happening => {
    const a = (p.address ?? {}) as { line1?: string; line2?: string; city?: string; pincode?: string; email?: string };
    return {
      event, key: `${event}:${p.id}${event === 'PICKUP_ASSIGNED' ? `:${p.pickupSheet?.sheetNo ?? ''}` : ''}`,
      customer: p.customer,
      shipper: { name: p.contactName, phone: p.phone, email: a.email, country: 'IN' },
      consignee: (p.shipments[0]?.consignee as Address) ?? null,
      vars: {
        pickupNo: p.pickupNo, pickupDate: istDate(p.pickupDate), timeSlot: p.timeSlot ?? '', contactName: p.contactName, pieces: p.pieces,
        address: [a.line1, a.line2, a.city, a.pincode].filter(Boolean).join(', '), reason: p.statusReason ?? '',
        sheetNo: p.pickupSheet?.sheetNo ?? '', staffName: p.pickupSheet?.assignedTo?.name ?? 'our pickup person',
        customerName: p.customer.name, companyName: p.customer.billingCompany?.name ?? fallback,
      },
    };
  };
  const ev = { ASSIGNED: 'PICKUP_ASSIGNED', PICKED: 'PICKUP_DONE', CANCELLED: 'PICKUP_CANCELLED' } as const;
  return [
    ...created.map((p) => one(p, 'PICKUP_REQUESTED')),
    ...changed.filter((p) => p.status !== 'ASSIGNED' || p.pickupSheet).map((p) => one(p, ev[p.status as keyof typeof ev])),
  ];
}

// ---------------------------------------------------------------- AWB changes

const num = (v: unknown) => (v === null || v === undefined || v === '' ? null : Number(v));

/** Weight change matches the customer's "higher / lower / both" choice. */
export const weightWanted = (choice: string | null | undefined, from: number, to: number) => (choice === 'HIGHER' ? to > from : choice === 'LOWER' ? to < from : to !== from);

export async function fromShipmentChanges({ prisma, company }: Ctx, since: Date, until: Date): Promise<Happening[]> {
  const w = { gt: since, lte: until };
  const [logs, voided, comments] = await Promise.all([
    prisma.auditLog.findMany({ where: { entity: 'shipment', createdAt: w, action: { in: ['update', 'forwarding_no', 'carrier_book', 'label_print', 'sales_billing'] } }, orderBy: { createdAt: 'asc' }, take: 5000 }),
    prisma.shipment.findMany({ where: { cancelledAt: w, status: 'CANCELLED' }, select: { ...shipmentSelect, cancelReason: true, cancelledById: true } }),
    prisma.shipmentComment.findMany({ where: { createdAt: w, internal: false }, select: { id: true, text: true, userId: true, shipmentId: true } }),
  ]);
  const ids = [...new Set([...logs.map((l) => l.entityId), ...comments.map((c) => c.shipmentId)])];
  const ships = new Map((await prisma.shipment.findMany({ where: { id: { in: ids } }, select: shipmentSelect })).map((s) => [s.id, s]));
  const users = new Map((await prisma.user.findMany({ where: { id: { in: comments.map((c) => c.userId).filter((x): x is string => !!x) } }, select: { id: true, name: true, customerId: true } })).map((u) => [u.id, u]));
  const fallback = await company();
  const out: Happening[] = [];
  // Label prints: the first print of an AWB is "printed", later ones "printed again".
  const printed = new Map<string, number>();
  const printLogs = logs.filter((l) => l.action === 'label_print');
  if (printLogs.length) {
    const earlier = await prisma.auditLog.groupBy({ by: ['entityId'], where: { entity: 'shipment', action: 'label_print', entityId: { in: printLogs.map((l) => l.entityId) }, createdAt: { lte: since } }, _count: true });
    for (const e of earlier) printed.set(e.entityId, e._count);
  }
  for (const l of logs) {
    const s = ships.get(l.entityId);
    if (!s || s.status === 'CANCELLED') continue;
    const d = (l.data ?? {}) as any;
    const st = s.customer.settings;
    if (l.action === 'update') {
      const ch = d.changes ?? {};
      const from = num(d._before?.chargeableWeight ?? ch.chargeableWeight?.from);
      const to = num(d._after?.chargeableWeight ?? ch.chargeableWeight?.to);
      if (from !== null && to !== null && from !== to && weightWanted(customerSection(st, 'options').weightChangePerAwb, from, to)) {
        out.push(shipmentHappening('WEIGHT_CHANGED', `WEIGHT_CHANGED:${l.id}`, s, fallback, { oldWeight: from, newWeight: to }));
      }
      const oc = ch.otherCharges;
      if (oc && num(oc.to)! > (num(oc.from) ?? 0)) {
        const extra = num(oc.to)! - (num(oc.from) ?? 0);
        out.push(shipmentHappening('EXTRA_CHARGES', `EXTRA_CHARGES:${l.id}`, s, fallback, { charges: `other charges Rs ${num(oc.from) ?? 0} -> Rs ${num(oc.to)}`, amount: extra.toFixed(2) }));
      }
      if (ch.forwardingNo && ch.forwardingNo.from && ch.forwardingNo.to) {
        out.push(shipmentHappening('FORWARDING_NO_CHANGED', `FORWARDING_NO_CHANGED:${l.id}`, s, fallback, { oldForwardingNo: ch.forwardingNo.from }));
      }
    } else if (l.action === 'forwarding_no' && d.from && d.to && d.from !== d.to) {
      out.push(shipmentHappening('FORWARDING_NO_CHANGED', `FORWARDING_NO_CHANGED:${l.id}`, s, fallback, { oldForwardingNo: d.from }));
    } else if (l.action === 'carrier_book') {
      out.push(shipmentHappening('LABEL_CREATED', `LABEL_CREATED:${s.id}:${d.forwardingNo ?? ''}`, s, fallback, { docUrl: s.labelFormat ? link({ k: 'label', i: s.id }) : link({ k: 'awb', i: s.id }) }));
      // Service switch "Send payment link email after label" (see PAYMENT_LINK).
    } else if (l.action === 'label_print') {
      const n = (printed.get(s.id) ?? 0) + 1;
      printed.set(s.id, n);
      out.push(shipmentHappening(n === 1 ? 'LABEL_PRINTED' : 'LABEL_REPRINTED', `LABEL_PRINT:${l.id}`, s, fallback));
    }
    void st;
  }
  for (const s of voided) {
    const auto = !s.cancelledById;
    out.push(shipmentHappening('AWB_VOID', `AWB_VOID:${s.id}`, s, fallback, { reason: s.cancelReason ? `Reason: ${s.cancelReason}` : '' }, { switchKeys: [auto ? 'send_auto_void_email_to_customer' : 'send_void_email_to_customer'] }));
  }
  for (const c of comments) {
    const s = ships.get(c.shipmentId);
    const u = c.userId ? users.get(c.userId) : undefined;
    if (!s || !u || u.customerId) continue; // staff comments the customer can see
    out.push(shipmentHappening('AWB_COMMENT', `AWB_COMMENT:${c.id}`, s, fallback, { comment: c.text, staffName: u.name }));
  }
  return out;
}

// ---------------------------------------------------------------- money, accounts

export async function fromAccounts({ prisma, company }: Ctx, since: Date, until: Date): Promise<Happening[]> {
  const w = { gt: since, lte: until };
  const [notes, users] = await Promise.all([
    prisma.customerNote.findMany({ where: { createdAt: w, status: 'ACTIVE' }, select: { id: true, noteNo: true, kind: true, noteDate: true, total: true, reason: true, customer: { select: customerSelect } } }),
    prisma.user.findMany({ where: { createdAt: w, customerId: { not: null }, active: true }, select: { id: true, name: true, email: true, customer: { select: customerSelect } } }),
  ]);
  const fallback = await company();
  const web = (process.env.PUBLIC_WEB_URL ?? '').replace(/\/$/, '');
  return [
    ...notes.map((n) => ({
      event: 'CREDIT_NOTE' as const, key: `CREDIT_NOTE:${n.id}`, customer: n.customer,
      vars: { noteNo: n.noteNo, kind: n.kind === 'DEBIT' ? 'Debit note' : 'Credit note', date: istDate(n.noteDate), amount: money(n.total).toFixed(2), reason: n.reason ?? '', customerName: n.customer.name, companyName: n.customer.billingCompany?.name ?? fallback },
    })),
    ...users.filter((u) => u.customer).map((u) => ({
      event: 'ACCOUNT_ACTIVATED' as const, key: `ACCOUNT_ACTIVATED:${u.id}`, customer: u.customer!,
      contact: { email: u.email },
      vars: { userName: u.name, loginId: u.email, portalUrl: web ? `${web}/login` : '', customerName: u.customer!.name, companyName: u.customer!.billingCompany?.name ?? fallback },
    })),
  ];
}

/** Daily (10:00 India time) credit limit, ageing and KYC reminders, once per customer / AWB per day. */
export async function fromDailyChecks({ prisma, company }: Ctx, since: Date, until: Date): Promise<Happening[]> {
  const out: Happening[] = [];
  const fallback = await company();
  const customers = await prisma.customer.findMany({ where: { active: true }, select: { ...customerSelect, creditLimit: true } });
  const withSwitch = (keys: string[]) => customers.filter((c) => keys.some((k) => swOn(c.settings, k)));
  const day = (m: Date) => m.toISOString().slice(0, 10);

  const credit = dueAt({ cycle: 'DAILY', time1: '10:00' }, since, until);
  if (credit) {
    for (const c of withSwitch(['send_whatsapp_credit_limit_notify']).filter((c) => money(c.creditLimit).gt(0))) {
      const { exposure } = await customerExposure(prisma, c.id);
      if (exposure.gt(c.creditLimit)) out.push({ event: 'CREDIT_LIMIT', key: `CREDIT_LIMIT:${c.id}:${day(credit)}`, customer: c, vars: { limit: money(c.creditLimit).toFixed(2), exposure: exposure.toFixed(2), awbNo: '', customerName: c.name, companyName: c.billingCompany?.name ?? fallback } });
    }
  }
  // Ageing: customer schedules (email / WhatsApp), daily by default.
  for (const c of withSwitch(['customer_aging_due_email', 'customer_aging_due_whatsapp'])) {
    const sch = customerSection(c.settings, 'schedules');
    const runs: [Channel, Date | null][] = [['EMAIL', dueAt(sch.agingEmail as Schedule, since, until, { cycle: 'DAILY', time1: '10:00' })], ['WHATSAPP', dueAt(sch.agingWhatsapp as Schedule, since, until, { cycle: 'DAILY', time1: '10:00' })]];
    if (!runs.some(([, m]) => m)) continue;
    const limit = Number((c.settings as any)?.billing?.agingLimitDays ?? 0) || 30;
    const open = (await invoiceOutstanding(prisma, { customerId: c.id })).filter((i) => i.outstanding.gt(0));
    const oldest = open.reduce<(typeof open)[number] | null>((m, i) => (!m || i.invoiceDate < m.invoiceDate ? i : m), null);
    if (!oldest) continue;
    for (const [ch, m] of runs) {
      if (!m) continue;
      const days = Math.floor((m.getTime() - oldest.invoiceDate.getTime()) / 86_400_000);
      if (days <= limit) continue;
      out.push({
        event: 'AGING_DUE', key: `AGING_DUE:${c.id}:${ch}:${m.toISOString()}`, customer: c, channels: [ch],
        vars: { ageingLimit: limit, oldestInvoice: oldest.invoiceNo, oldestDays: days, outstanding: open.reduce((s, i) => s.add(i.outstanding), money(0)).toFixed(2), customerName: c.name, companyName: c.billingCompany?.name ?? fallback },
      });
    }
  }
  // KYC: open non-document AWBs of the last 30 days with no KYC number and no KYC file.
  const kyc = dueAt({ cycle: 'DAILY', time1: '10:00' }, since, until);
  const kycCustomers = withSwitch(['send_kyc_not_update_consignee', 'send_kyc_not_update_customer', 'send_email_kyc_not_update_consignee', 'send_email_kyc_not_update_customer']);
  if (kyc && kycCustomers.length) {
    const list = await prisma.shipment.findMany({
      where: { customerId: { in: kycCustomers.map((c) => c.id) }, docType: { not: 'DOX' }, status: { notIn: ['DELIVERED', 'CANCELLED', 'RTO'] }, bookingDate: { gte: new Date(kyc.getTime() - 30 * 86_400_000) }, attachments: { none: { kind: 'KYC' } } },
      select: shipmentSelect, take: 2000,
    });
    for (const s of list) {
      const exp = s.destCountry !== 'IN';
      const party = (exp ? s.shipper : s.consignee) as { kycType?: string; kycNo?: string } | null;
      if (party?.kycNo) continue;
      out.push(shipmentHappening('KYC_PENDING', `KYC_PENDING:${s.id}`, s, fallback, { missing: exp ? 'shipper ID / GSTIN' : 'consignee ID' }));
    }
  }
  return out;
}

// ---------------------------------------------------------------- reports by email

const listOf = (rows: { awbNo: string; consignee: unknown; destCity: string | null; destCountry: string; pieces: number; chargeableWeight: unknown }[], more: (r: any) => string = () => '') =>
  rows.slice(0, 200).map((r) => `${r.awbNo}  ${(r.consignee as Address)?.name ?? ''}  ${r.destCity ?? ''} ${r.destCountry}  ${r.pieces} pcs  ${Number(r.chargeableWeight)} kg${more(r)}`).join('\n') + (rows.length > 200 ? `\n... and ${rows.length - 200} more` : '');

export async function fromDigests({ prisma, company }: Ctx, since: Date, until: Date): Promise<Happening[]> {
  const out: Happening[] = [];
  const fallback = await company();
  const customers = await prisma.customer.findMany({ where: { active: true }, select: customerSelect });
  const on = (c: (typeof customers)[number], k: string) => swOn(c.settings, k);
  const base = (c: (typeof customers)[number]) => ({ customerName: c.name, companyName: c.billingCompany?.name ?? fallback });
  const pick = { awbNo: true, consignee: true, destCity: true, destCountry: true, pieces: true, chargeableWeight: true, productCode: true, projectCode: true, status: true, onHold: true } as const;

  // Bookings of the previous day, 09:00 India time.
  const morning = dueAt({ cycle: 'DAILY', time1: '09:00' }, since, until);
  if (morning) {
    const y = previousIstDay(morning);
    for (const c of customers.filter((c) => on(c, 'send_booking_daily') || on(c, 'send_booking_email_daily_product_format') || on(c, 'send_booking_email_daily_with_pdf'))) {
      const rows = await prisma.shipment.findMany({ where: { customerId: c.id, bookingDate: { gte: y.from, lte: y.to }, status: { not: 'CANCELLED' } }, select: { ...pick, id: true }, orderBy: { awbNo: 'asc' } });
      if (!rows.length) continue;
      const byProduct = on(c, 'send_booking_email_daily_product_format');
      const pdf = on(c, 'send_booking_email_daily_with_pdf');
      const list = byProduct
        ? [...new Set(rows.map((r) => r.productCode || 'General'))].map((p) => `${p}:\n${listOf(rows.filter((r) => (r.productCode || 'General') === p))}`).join('\n\n')
        : listOf(rows, pdf ? (r) => `  ${link({ k: 'awb', i: r.id })}` : undefined);
      out.push({ event: 'DAILY_BOOKINGS', key: `DAILY_BOOKINGS:${c.id}:${y.label}`, customer: c, vars: { date: y.label, count: rows.length, list, reportUrl: '', ...base(c) } });
    }
    // Yesterday's in-scan.
    for (const c of customers.filter((c) => on(c, 'send_yesterday_inscan_email'))) {
      const rows = await prisma.shipment.findMany({ where: { customerId: c.id, inScannedAt: { gte: y.from, lte: y.to } }, select: pick, orderBy: { awbNo: 'asc' } });
      if (rows.length) out.push({ event: 'DAILY_INSCAN', key: `DAILY_INSCAN:${c.id}:${y.label}`, customer: c, vars: { date: y.label, count: rows.length, list: listOf(rows), reportUrl: '', ...base(c) } });
    }
  }
  // Weight changes: daily (09:00, previous day) and twice a day (13:00, 19:00, since the run before).
  const wtCustomers = customers.filter((c) => on(c, 'send_wt_change_daily') || on(c, 'send_wt_change_twice_daily'));
  for (const c of wtCustomers) {
    const twice = on(c, 'send_wt_change_twice_daily');
    const m = twice ? dueAt({ cycle: 'TWICE_A_DAY', time1: '13:00', time2: '19:00' }, since, until) : morning;
    if (!m) continue;
    const range = twice ? { from: new Date(m.getTime() - (m.getUTCHours() < 10 ? 18 : 6) * 3_600_000), to: m, label: `${m.toISOString().slice(0, 10)} ${istTime(m).slice(-8)}` } : previousIstDay(m);
    const logs = await prisma.auditLog.findMany({ where: { entity: 'shipment', action: 'update', createdAt: { gte: range.from, lte: range.to } }, select: { entityId: true, data: true } });
    const opts = customerSection(c.settings, 'options');
    const choice = twice ? opts.weightChangeTwiceDaily : opts.weightChangeDaily;
    const changed = new Map<string, [number, number]>();
    for (const l of logs) {
      const d = (l.data ?? {}) as any;
      const from = num(d._before?.chargeableWeight);
      const to = num(d._after?.chargeableWeight);
      if (from === null || to === null || from === to) continue;
      const prev = changed.get(l.entityId);
      changed.set(l.entityId, [prev ? prev[0] : from, to]);
    }
    const rows = await prisma.shipment.findMany({ where: { customerId: c.id, id: { in: [...changed.keys()] } }, select: { ...pick, id: true } });
    const hits = rows.filter((r) => weightWanted(choice, changed.get(r.id)![0], changed.get(r.id)![1]));
    if (hits.length) out.push({ event: 'DAILY_WEIGHT_CHANGES', key: `DAILY_WEIGHT_CHANGES:${c.id}:${m.toISOString()}`, customer: c, vars: { date: range.label, count: hits.length, list: listOf(hits, (r) => `  (${changed.get(r.id)![0]} -> ${changed.get(r.id)![1]} kg)`), reportUrl: '', ...base(c) } });
  }
  // Inventory: AWBs received at the hub and not dispatched yet, on the customer's schedule (daily 10:00 by default).
  for (const c of customers.filter((c) => on(c, 'customer_send_auto_inventory_email'))) {
    const m = dueAt(customerSection(c.settings, 'schedules').inventoryEmail as Schedule, since, until, { cycle: 'DAILY', time1: '10:00' });
    if (!m) continue;
    const rows = await prisma.shipment.findMany({ where: { customerId: c.id, status: { in: ['IN_SCANNED', 'BAGGED'] } }, select: pick, orderBy: { awbNo: 'asc' } });
    out.push({ event: 'INVENTORY', key: `INVENTORY:${c.id}:${m.toISOString()}`, customer: c, vars: { date: istDate(m), count: rows.length, list: rows.length ? listOf(rows) : 'No AWBs waiting at our hub.', reportUrl: '', ...base(c) } });
  }
  // Auto MIS: the customer's saved report on its schedule, as a CSV link; project-wise, void and hold variants.
  for (const c of customers.filter((c) => ['customer_send_auto_mis_email', 'customer_auto_mis_project_wise', 'customer_auto_mis_void_docket', 'customer_auto_mis_hold_docket'].some((k) => on(c, k)))) {
    const mis = customerSection(c.settings, 'schedules').misEmail as Schedule & { reportId?: string | null; range?: string | null };
    const m = dueAt(mis, since, until, { cycle: 'DAILY', time1: '09:00' });
    if (!m) continue;
    const toDay = previousIstDay(new Date(m.getTime() + 86_400_000)).label;
    const fromDay = mis.range === 'LAST_TWO_MONTHS' ? new Date(new Date(toDay).getTime() - 61 * 86_400_000).toISOString().slice(0, 10) : `${toDay.slice(0, 8)}01`;
    const report = mis.reportId ? await prisma.savedReport.findUnique({ where: { id: mis.reportId }, select: { id: true, name: true } }) : null;
    const when = { gte: new Date(`${fromDay}T00:00:00+05:30`), lte: new Date(`${toDay}T23:59:59+05:30`) };
    const sets: [string, string, object][] = [];
    if (on(c, 'customer_send_auto_mis_email') || on(c, 'customer_auto_mis_project_wise')) sets.push(['all', report?.name ?? 'MIS report', { status: { not: 'CANCELLED' } }]);
    if (on(c, 'customer_auto_mis_void_docket')) sets.push(['void', 'Cancelled (void) AWBs', { status: 'CANCELLED' }]);
    if (on(c, 'customer_auto_mis_hold_docket')) sets.push(['hold', 'AWBs on hold', { OR: [{ onHold: true }, { status: 'ON_HOLD' }] }]);
    for (const [kind, name, where] of sets) {
      const rows = await prisma.shipment.findMany({ where: { customerId: c.id, bookingDate: when, ...where }, select: pick, orderBy: { awbNo: 'asc' } });
      const projects = kind === 'all' && on(c, 'customer_auto_mis_project_wise') ? [...new Set(rows.map((r) => r.projectCode || 'No project'))] : [null];
      for (const p of projects) {
        const mine = p === null ? rows : rows.filter((r) => (r.projectCode || 'No project') === p);
        out.push({
          event: 'MIS_REPORT', key: `MIS_REPORT:${c.id}:${kind}:${p ?? ''}:${m.toISOString()}`, customer: c,
          vars: { date: `${fromDay} to ${toDay}`, count: mine.length, list: listOf(mine), reportName: p ? `${name} - ${p}` : name, reportUrl: report && kind === 'all' ? link({ k: 'mis', i: c.id, r: report.id, f: fromDay, t: toDay }) : '', ...base(c) },
        });
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- vendor pickup emails

const VENDOR_PICKUP_TEXT = {
  REQUESTED: { subject: 'Pickup request {{pickupNo}}', body: 'Please pick up {{pieces}} pcs for {{customerName}} on {{pickupDate}} {{timeSlot}}.\nContact: {{contactName}} {{phone}}\nAddress: {{address}}\n\nRegards,\n{{companyName}}' },
  CANCELLED: { subject: 'Pickup {{pickupNo}} cancelled', body: 'Pickup {{pickupNo}} for {{customerName}} on {{pickupDate}} is cancelled. {{reason}}\n\nRegards,\n{{companyName}}' },
};

/**
 * Pickup emails to the customer's pickup vendor (customer switch "Default vendor
 * in pickup request" + the vendor picked on the form). Vendor switches send them:
 * on request create, on assignment ("Send pickup email to vendor") and on cancel.
 * The vendor form's pickup / cancel pickup email (to, cc, subject, body) is used,
 * else the vendor's email and a standard text.
 */
export async function vendorPickupMails({ prisma, company }: Ctx, since: Date, until: Date): Promise<Prisma.NotificationCreateManyInput[]> {
  const w = { gt: since, lte: until };
  const select = { id: true, pickupNo: true, pickupDate: true, timeSlot: true, contactName: true, phone: true, address: true, pieces: true, status: true, statusReason: true, customer: { select: customerSelect } } as const;
  const [created, changed] = await Promise.all([
    prisma.pickupRequest.findMany({ where: { createdAt: w }, select }),
    prisma.pickupRequest.findMany({ where: { updatedAt: w, status: { in: ['ASSIGNED', 'CANCELLED'] } }, select }),
  ]);
  const vendorIds = new Set<string>();
  const vendorOf = (c: { settings: unknown }) => (swOn(c.settings, 'pickup_vendor_request') ? customerSection(c.settings, 'options').pickupVendorId ?? null : null);
  for (const p of [...created, ...changed]) { const v = vendorOf(p.customer); if (v) vendorIds.add(v); }
  if (!vendorIds.size) return [];
  const vendors = new Map((await prisma.vendor.findMany({ where: { id: { in: [...vendorIds] } }, select: { id: true, settings: true } })).map((v) => [v.id, v]));
  const fallback = await company();
  const rows: Prisma.NotificationCreateManyInput[] = [];
  const add = (p: (typeof created)[number], kind: 'REQUESTED' | 'ASSIGNED' | 'CANCELLED') => {
    const vid = vendorOf(p.customer);
    const v = vid ? vendors.get(vid) : undefined;
    if (!v) return;
    const st = (v.settings ?? {}) as { email?: string | null; pickupEmail?: Mail; cancelPickupEmail?: Mail; switches?: Record<string, boolean> };
    const sw = { REQUESTED: 'send_pickup_email_on_pickuprequest_create', ASSIGNED: 'send_pickup_email', CANCELLED: 'send_cancel_pickup_email' }[kind];
    if (st.switches?.[sw] !== true) return;
    const mail = (kind === 'CANCELLED' ? st.cancelPickupEmail : st.pickupEmail) ?? {};
    const text = VENDOR_PICKUP_TEXT[kind === 'CANCELLED' ? 'CANCELLED' : 'REQUESTED'];
    const to = [mail.to || st.email, mail.cc].filter(Boolean).join(', ').split(/[,;]/).map((x) => x.trim()).filter(isEmail);
    if (!to.length) return;
    const a = (p.address ?? {}) as { line1?: string; line2?: string; city?: string; pincode?: string };
    const vars = {
      pickupNo: p.pickupNo, pickupDate: istDate(p.pickupDate), timeSlot: p.timeSlot ?? '', contactName: p.contactName, phone: p.phone, pieces: p.pieces,
      address: [a.line1, a.line2, a.city, a.pincode].filter(Boolean).join(', '), reason: p.statusReason ?? '', customerName: p.customer.name, companyName: p.customer.billingCompany?.name ?? fallback,
    };
    rows.push({
      event: `VENDOR_PICKUP_${kind}`, channel: 'EMAIL', recipient: 'VENDOR', to: to.join(', '),
      subject: render(mail.subject || text.subject, vars), body: render(mail.body || text.body, vars),
      customerId: p.customer.id, dedupeKey: `VENDOR_PICKUP_${kind}:${p.id}:${v.id}`,
    });
  };
  for (const p of created) add(p, 'REQUESTED');
  for (const p of changed) add(p, p.status === 'CANCELLED' ? 'CANCELLED' : 'ASSIGNED');
  return rows;
}
type Mail = { to?: string | null; cc?: string | null; subject?: string | null; body?: string | null };

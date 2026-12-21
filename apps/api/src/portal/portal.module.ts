import { applies, swOn } from '../notifications/switch-map';
import { fmtRequired, fmtU } from '../common/validators';
import { istEndOpt, istStartOpt } from '../common/dates';
import { BadRequestException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import * as bcrypt from 'bcryptjs';
import { z } from 'zod';
import { AccountsModule, AccountsService } from '../accounts/accounts.module';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit, auditChange } from '../common/audit';
import { ZodBody, ZodQuery } from '../common/zod';
import { CrmModule, TicketsService } from '../crm/crm.module';
import { Prisma } from '../generated/prisma/client';
import { invoiceHtml, InvoicesModule, InvoicesService } from '../invoices/invoices.module';
import { PickupsModule, PickupsService } from '../pickups/pickups.module';
import { PrismaService } from '../prisma/prisma.service';
import { RatesModule, RatesService } from '../rates/rates.module';
import { PortalBookingSchema } from '../shipments/shipments.schemas';
import { ShipmentsModule } from '../shipments/shipments.module';
import { ShipmentsService } from '../shipments/shipments.service';
import { ci, jsonNameContains } from '../common/db';
import { switchOn, customerSection } from '../masters/party-settings';
import { laneIssue } from '../masters/route-switches';

/**
 * Portal label print: service / vendor switches "Hide label print option / label
 * PDF in portal" and the customer's "Hide label print" switch stop it; the customer
 * switch "Ignore all settings and allow customer to print label" wins over them.
 */
export async function portalLabelAllowed(prisma: PrismaService, shipmentId: string) {
  const s = await prisma.shipment.findUniqueOrThrow({ where: { id: shipmentId }, select: { customer: { select: { settings: true } }, service: { select: { settings: true, vendor: { select: { settings: true } } } } } });
  if (switchOn(s.customer.settings, 'ignore_all_setting_and_allow_cust_to_print_label')) return true;
  const hidden = (st: unknown) => switchOn(st, 'hide_label_print_option_portal') || switchOn(st, 'hide_label_pdf_portal');
  return !(hidden(s.service.settings) || hidden(s.service.vendor.settings) || switchOn(s.customer.settings, 'hide_label_print_in_awb_entry'));
}

/**
 * Customer portal API. Every route here is for a login tied to one customer
 * with the `portal:use` permission, and only ever reads or writes that customer's data.
 */
export { PortalGuard } from './portal.guard';
import { PortalGuard } from './portal.guard';
import { CustomerKycController, kycRequired, PortalKycController } from './kyc';

/** Shipment fields a customer may see (no purchase cost, vendor or carrier logs). */
const shipmentSelect = (showForwarding: boolean) =>
  ({
    id: true, awbNo: true, bookingDate: true, status: true, docType: true, referenceNo: true, shipper: true, consignee: true,
    originCountry: true, destCountry: true, destCity: true, pieces: true, actualWeight: true, volumetricWeight: true, chargeableWeight: true,
    declaredValue: true, currency: true, contents: true, paymentMode: true, freight: true, fuelSurcharge: true, otherCharges: true, taxableAmount: true,
    deliveredAt: true, receiverName: true, forwardingNo: showForwarding, labelFormat: true,
    service: { select: { code: true, name: true } },
    invoice: { select: { id: true, invoiceNo: true } },
  }) satisfies Prisma.ShipmentSelect;

const CHARGES = ['freight', 'fuelSurcharge', 'otherCharges', 'taxableAmount'] as const;
/**
 * Service switches on what a customer sees of an AWB: "Do not show billing history"
 * hides its charges, "Show service field in portal" off hides the service.
 */
export function portalView<T extends Record<string, any>>(row: T, serviceSettings: unknown): T {
  const out: Record<string, any> = { ...row };
  if (switchOn(serviceSettings, 'do_not_show_billing_history')) for (const k of CHARGES) if (k in out) out[k] = null;
  if (!applies(serviceSettings, 'show_service_field_from_portal')) out.service = null;
  return out as T;
}

const ListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
  q: z.string().trim().optional(),
  status: z.string().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});
const QuoteSchema = z.object({
  serviceId: z.string().optional(),
  destCountry: z.string().trim().length(2).toUpperCase(),
  docType: z.enum(['DOX', 'NDOX']).default('NDOX'),
  actualWeight: z.coerce.number().min(0).optional(),
  boxes: z.array(z.object({ length: z.coerce.number().positive(), breadth: z.coerce.number().positive(), height: z.coerce.number().positive(), weight: z.coerce.number().min(0) })).default([]),
});
// Customers book on credit for themselves; hub, carrier push and AWB number are decided by staff.
const BookSchema = PortalBookingSchema;
const PickupSchema = z.object({
  contactName: z.string().trim().min(1).max(120),
  phone: fmtRequired('phone'),
  address: z.object({ line1: z.string().trim().min(1).max(200), line2: z.string().trim().max(200).optional(), city: z.string().trim().min(1).max(80), state: z.string().trim().max(80).optional(), pincode: z.string().trim().max(20).optional() }),
  pickupDate: z.coerce.date(),
  timeSlot: z.string().trim().max(40).optional(),
  pieces: z.coerce.number().int().positive().default(1),
  weight: z.coerce.number().min(0).optional(),
  remarks: z.string().trim().max(300).optional(),
});
const TicketSchema = z.object({
  awbNo: z.string().trim().toUpperCase().optional(),
  category: z.enum(['DELAY', 'DAMAGE', 'LOST', 'SHORT_DELIVERY', 'WRONG_DELIVERY', 'PICKUP', 'BILLING', 'CUSTOMS', 'OTHER']),
  priority: z.enum(['LOW', 'MEDIUM', 'HIGH']).default('MEDIUM'),
  subject: z.string().trim().min(3).max(200),
  description: z.string().trim().max(4000).optional(),
  contactName: z.string().trim().max(120).optional(),
  contactPhone: z.string().trim().max(30).optional(),
});
const LedgerQuery = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional() });

@Injectable()
export class PortalService {
  constructor(private readonly prisma: PrismaService) {}

  async customer(user: AuthUser) {
    const c = await this.prisma.customer.findUnique({
      where: { id: user.customerId! },
      select: { id: true, code: true, name: true, contactPerson: true, email: true, phone: true, address: true, city: true, state: true, pincode: true, country: true, gstin: true, creditLimit: true, walletEnabled: true, walletBalance: true, walletLowAlert: true, settings: true, active: true },
    });
    if (!c || !c.active) throw new ForbiddenException('Your account is inactive. Please contact us.');
    return c;
  }

  showForwarding(c: { settings: unknown }) {
    return customerSection(c.settings, 'portal').showForwardingNo;
  }

  /** Portal switches from the customer form (Portal tab). */
  async features(user: AuthUser) {
    return customerSection((await this.customer(user)).settings, 'portal');
  }

  async need(user: AuthUser, k: 'allowBooking' | 'allowPickupRequest' | 'allowSpotRate' | 'showInvoices', what: string) {
    if (!(await this.features(user))[k]) throw new ForbiddenException(`${what} is not open for your account. Please contact us.`);
  }

  async shipment(user: AuthUser, idOrAwb: string) {
    const c = await this.customer(user);
    const s = await this.prisma.shipment.findFirst({
      where: { customerId: c.id, OR: [{ id: idOrAwb }, { awbNo: idOrAwb.toUpperCase() }] },
      select: {
        ...shipmentSelect(this.showForwarding(c)),
        boxes: { select: { length: true, breadth: true, height: true, weight: true } },
        items: { select: { description: true, hsCode: true, quantity: true, unitValue: true } },
        events: { orderBy: { eventAt: 'desc' }, select: { code: true, description: true, location: true, eventAt: true } },
        podPath: true,
        service: { select: { code: true, name: true, settings: true, vendor: { select: { settings: true } } } },
      },
    });
    if (!s) throw new NotFoundException('AWB not found');
    const { podPath, service: { settings: svSettings, vendor, ...svc }, ...rest } = s;
    const view = portalView({ ...rest, service: svc as typeof svc | null }, svSettings);
    // Service / vendor switch "Hide API POD image from portal".
    const podHidden = switchOn(svSettings, 'hide_pod_image_from_portal') || switchOn(vendor.settings, 'hide_pod_image_from_portal');
    return { ...view, hasPod: !!podPath && !podHidden, labelAllowed: await portalLabelAllowed(this.prisma, s.id) };
  }
}

@Controller('portal')
@UseGuards(PortalGuard)
export class PortalController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly portal: PortalService,
    private readonly shipments: ShipmentsService,
    private readonly rates: RatesService,
    private readonly pickups: PickupsService,
    private readonly invoices: InvoicesService,
    private readonly accounts: AccountsService,
    private readonly tickets: TicketsService,
  ) {}

  @Get('me') @RequirePermission('portal:use')
  async me(@CurrentUser() u: AuthUser) {
    const c = await this.portal.customer(u);
    const [o, byStatus, openTickets, pendingPickups] = await Promise.all([
      this.accounts.outstanding(c.id),
      this.prisma.shipment.groupBy({ by: ['status'], where: { customerId: c.id, bookingDate: { gte: new Date(Date.now() - 30 * 86_400_000) } }, _count: true }),
      this.prisma.ticket.count({ where: { customerId: c.id, status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER'] } } }),
      this.prisma.pickupRequest.count({ where: { customerId: c.id, status: { in: ['PENDING', 'ASSIGNED'] } } }),
    ]);
    const row = o.rows[0];
    const { settings, active, ...customer } = c;
    // Customer switch "Enable total count report in dashboard": all-time totals by status.
    const totals = swOn(settings, 'enable_total_docket_report')
      ? Object.fromEntries((await this.prisma.shipment.groupBy({ by: ['status'], where: { customerId: c.id }, _count: true })).map((r) => [r.status, r._count]))
      : null;
    const p = customerSection(settings, 'portal');
    return {
      user: { name: u.name, email: u.email },
      customer,
      features: { allowBooking: p.allowBooking, allowPickupRequest: p.allowPickupRequest, allowSpotRate: p.allowSpotRate, showRates: p.showRates, showInvoices: p.showInvoices, dutyOption: switchOn(settings, 'show_duty_option_in_portal') },
      // Switch "Show KYC page in customer portal after login": the portal opens the KYC page until it is submitted.
      kycRequired: kycRequired(settings),
      account: row ? { balance: row.balance, unbilled: row.unbilled, exposure: row.exposure, overLimit: row.overLimit, ageing: row.ageing } : null,
      last30: Object.fromEntries(byStatus.map((r) => [r.status, r._count])),
      totals,
      openTickets,
      pendingPickups,
    };
  }

  // ----- shipments -----

  @Get('services') @RequirePermission('portal:use')
  async services(@CurrentUser() u: AuthUser) {
    // Only services this customer has a sale rate for (own or general tariff).
    const contracts = await this.prisma.rateContract.findMany({
      where: { kind: 'CUSTOMER', OR: [{ customerId: u.customerId }, { customerId: null }], service: { active: true } },
      select: { service: { select: { id: true, code: true, name: true, mode: true, settings: true } } },
      distinct: ['serviceId'],
    });
    const allowed = customerSection((await this.portal.customer(u)).settings, 'booking').allowedServiceIds;
    // ITD service switch "Hide service in portal"
    return contracts
      .map((c) => c.service)
      .filter((s) => (!allowed.length || allowed.includes(s.id)) && !switchOn(s.settings, 'hide_this_service_in_portal'))
      .map(({ settings: _s, ...s }) => s)
      .sort((a, b) => a.code.localeCompare(b.code));
  }

  @Post('quote') @RequirePermission('portal:use')
  async quote(@ZodBody(QuoteSchema) b: z.infer<typeof QuoteSchema>, @CurrentUser() u: AuthUser) {
    const c = await this.portal.customer(u);
    // Lane switches: only services that run from the customer's country to the destination.
    const list = await this.prisma.service.findMany({ where: { id: { in: (await this.services(u)).map((s) => s.id) } }, select: { id: true, code: true, settings: true } });
    const allowed = list.filter((s) => !laneIssue(s.settings, s.code, c.country || 'IN', b.destCountry)).map((s) => s.id);
    const serviceIds = b.serviceId ? allowed.filter((x) => x === b.serviceId) : allowed;
    const at = new Date();
    const showRates = (await this.portal.features(u)).showRates;
    const quotes = await Promise.all(serviceIds.map((serviceId) => this.rates.quoteService({ ...b, customerId: u.customerId!, serviceId, at })));
    return quotes
      .filter((q) => q.sale)
      // With "show rates" off the customer still picks a service, but sees no prices.
      .map((q) => { const { contractId, ...sale } = q.sale!; return { serviceId: q.serviceId, serviceCode: q.serviceCode, serviceName: q.serviceName, weights: q.weights, sale: showRates ? sale : null, order: sale.taxableAmount.toNumber() }; })
      .sort((a, b) => a.order - b.order)
      .map(({ order, ...q }) => q);
  }

  @Get('shipments') @RequirePermission('portal:use')
  async list(@ZodQuery(ListQuery) q: z.infer<typeof ListQuery>, @CurrentUser() u: AuthUser) {
    const c = await this.portal.customer(u);
    const where: Prisma.ShipmentWhereInput = {
      customerId: c.id,
      status: q.status ? { in: q.status.split(',') as any } : undefined,
      bookingDate: q.from || q.to ? { gte: istStartOpt(q.from), lte: istEndOpt(q.to) } : undefined,
      OR: q.q
        ? [{ awbNo: { contains: q.q, ...ci() } }, { referenceNo: { contains: q.q, ...ci() } }, ...(jsonNameContains('consignee', q.q) as Prisma.ShipmentWhereInput[])]
        : undefined,
    };
    const [items, total] = await Promise.all([
      this.prisma.shipment.findMany({ where, orderBy: { bookingDate: 'desc' }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, select: { ...shipmentSelect(this.portal.showForwarding(c)), service: { select: { code: true, name: true, settings: true } } } }),
      this.prisma.shipment.count({ where }),
    ]);
    return { items: items.map(({ service: { settings, ...service }, ...s }) => portalView({ ...s, service }, settings)), total, page: q.page, pageSize: q.pageSize };
  }

  @Post('shipments') @RequirePermission('portal:use')
  async book(@ZodBody(BookSchema) b: z.infer<typeof BookSchema>, @CurrentUser() u: AuthUser) {
    await this.portal.need(u, 'allowBooking', 'Online booking');
    if (kycRequired((await this.portal.customer(u)).settings)) throw new ForbiddenException('Please submit your KYC first (KYC page in the portal).');
    // Switch "Show duty option in portal": without it the customer cannot choose who pays duties.
    if (b.incoterm && !switchOn((await this.portal.customer(u)).settings, 'show_duty_option_in_portal')) b = { ...b, incoterm: undefined };
    const s = await this.shipments.create({ ...b, customerId: u.customerId!, paymentMode: 'CREDIT', bookWithCarrier: false } as any, u);
    if (!(b as { pickupRequestId?: string }).pickupRequestId) await this.autoPickup(s.id, u).catch(() => undefined); // the AWB stands even if the pickup cannot be raised
    return this.portal.shipment(u, s.id);
  }

  /** Service switch "Pickup by default for all AWBs": a portal booking raises a pickup request from the shipper address. */
  private async autoPickup(shipmentId: string, u: AuthUser) {
    const s = await this.prisma.shipment.findUniqueOrThrow({ where: { id: shipmentId }, select: { id: true, pieces: true, shipper: true, service: { select: { settings: true } } } });
    if (!switchOn(s.service.settings, 'by_default_pickup_for_all_awbs')) return;
    const c = await this.portal.customer(u);
    const wanted = customerSection(c.settings, 'portal').pickupHubId ?? undefined;
    const hub = (wanted && (await this.prisma.hub.findFirst({ where: { id: wanted, active: true } }))) || (await this.prisma.hub.findFirst({ where: { active: true }, orderBy: { code: 'asc' } }));
    const a = (s.shipper ?? {}) as { name?: string; phone?: string; line1?: string; line2?: string; city?: string; state?: string; pincode?: string };
    if (!hub || !a.line1 || !a.city || !a.phone) return;
    const p = await this.pickups.create({
      customerId: c.id, hubId: hub.id, contactName: a.name || c.name, phone: a.phone, pickupDate: new Date(), pieces: s.pieces, priority: false,
      address: { line1: a.line1, line2: a.line2 || undefined, city: a.city, state: a.state || undefined, pincode: a.pincode || undefined },
    } as any, u);
    await this.prisma.shipment.update({ where: { id: s.id }, data: { pickupRequestId: p.id } });
  }

  @Get('shipments/:awb') @RequirePermission('portal:use')
  get(@Param('awb') awb: string, @CurrentUser() u: AuthUser) {
    return this.portal.shipment(u, awb);
  }

  @Get('shipments/:awb/label') @RequirePermission('portal:use')
  async label(@Param('awb') awb: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const l = await this.shipments.label(awb, u); // checks the customer
    if (!(await portalLabelAllowed(this.prisma, l.id))) throw new ForbiddenException('Label print is not available for this service. Please contact us for the label.');
    await this.prisma.auditLog.create({ data: { userId: u.id, entity: 'shipment', entityId: l.id, action: 'label_print', data: { kind: 'carrier', portal: true } } });
    res.setHeader('Content-Type', l.format === 'PDF' ? 'application/pdf' : 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${l.awbNo}.${l.format.toLowerCase()}"`);
    res.send(l.data);
  }

  @Post('shipments/:awb/cancel') @RequirePermission('portal:use')
  async cancel(@Param('awb') awb: string, @CurrentUser() u: AuthUser) {
    const s = await this.portal.shipment(u, awb);
    // Only before we have touched it.
    if (s.status !== 'BOOKED') throw new BadRequestException('This AWB is already being processed. Please raise a complaint to cancel it.');
    await this.shipments.cancel(s.id, 'Cancelled by customer on portal', u);
    return this.portal.shipment(u, s.id);
  }

  // ----- pickups -----

  @Get('pickups') @RequirePermission('portal:use')
  pickupList(@CurrentUser() u: AuthUser) {
    return this.prisma.pickupRequest.findMany({
      where: { customerId: u.customerId! },
      orderBy: { pickupDate: 'desc' },
      take: 100,
      select: { id: true, pickupNo: true, pickupDate: true, timeSlot: true, status: true, contactName: true, phone: true, address: true, pieces: true, weight: true, remarks: true, statusReason: true },
    });
  }

  @Post('pickups') @RequirePermission('portal:use')
  async pickup(@ZodBody(PickupSchema) b: z.infer<typeof PickupSchema>, @CurrentUser() u: AuthUser) {
    await this.portal.need(u, 'allowPickupRequest', 'Pickup request');
    const c = await this.portal.customer(u);
    const wanted = customerSection(c.settings, 'portal').pickupHubId ?? undefined;
    const hub = (wanted && (await this.prisma.hub.findFirst({ where: { id: wanted, active: true } }))) || (await this.prisma.hub.findFirst({ where: { active: true }, orderBy: { code: 'asc' } }));
    if (!hub) throw new BadRequestException('Pickups are not available right now. Please call us.');
    return this.pickups.create({ ...b, customerId: c.id, hubId: hub.id, priority: false }, u);
  }

  // ----- billing -----

  @Get('invoices') @RequirePermission('portal:use')
  async invoiceList(@CurrentUser() u: AuthUser) {
    await this.portal.need(u, 'showInvoices', 'Invoices');
    const o = await this.accounts.outstanding(u.customerId!);
    const open = new Map((o.rows[0]?.invoices ?? []).map((i: any) => [i.id, i.outstanding]));
    const list = await this.prisma.invoice.findMany({
      where: { customerId: u.customerId!, status: 'FINAL' },
      orderBy: { invoiceDate: 'desc' },
      select: { id: true, invoiceNo: true, invoiceDate: true, periodFrom: true, periodTo: true, taxableAmount: true, total: true, _count: { select: { shipments: true } } },
    });
    return list.map((i) => ({ ...i, outstanding: open.get(i.id) ?? 0 }));
  }

  @Get('invoices/:id/print') @RequirePermission('portal:use')
  async invoicePrint(@Param('id') id: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    await this.portal.need(u, 'showInvoices', 'Invoices');
    const inv = await this.invoices.get(id);
    if (inv.customerId !== u.customerId || inv.status !== 'FINAL') throw new NotFoundException('Invoice not found');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(invoiceHtml(inv));
  }

  @Get('ledger') @RequirePermission('portal:use')
  async ledger(@ZodQuery(LedgerQuery) q: z.infer<typeof LedgerQuery>, @CurrentUser() u: AuthUser) {
    await this.portal.need(u, 'showInvoices', 'Ledger');
    return this.accounts.ledger(u.customerId!, q);
  }

  // ----- complaints -----

  @Get('tickets') @RequirePermission('portal:use')
  async ticketList(@CurrentUser() u: AuthUser) {
    const list = await this.tickets.list({ mine: false, overdue: false, unassigned: false } as any, u);
    return list.map(({ assignedTo, assignedToId, createdById, ...t }: any) => ({ ...t, handledBy: assignedTo?.name ?? null }));
  }

  @Post('tickets') @RequirePermission('portal:use')
  ticket(@ZodBody(TicketSchema) b: z.infer<typeof TicketSchema>, @CurrentUser() u: AuthUser) {
    return this.tickets.create({ ...b, subType: null, description: b.description ?? null, contactName: b.contactName ?? u.name, contactPhone: b.contactPhone ?? null, contactEmail: u.email }, u);
  }

  @Get('tickets/:id') @RequirePermission('portal:use')
  async ticketGet(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const t = await this.tickets.get(id, u); // scoped to the customer, internal notes removed
    const { assignedTo, createdById, assignedToId, ...rest } = t as any;
    return { ...rest, handledBy: assignedTo?.name ?? null };
  }

  @Post('tickets/:id/comments') @RequirePermission('portal:use')
  async ticketComment(@Param('id') id: string, @ZodBody(z.object({ body: z.string().trim().min(1).max(4000) })) b: { body: string }, @CurrentUser() u: AuthUser) {
    await this.tickets.comment(id, { body: b.body, internal: false }, u);
    return this.ticketGet(id, u);
  }
}

// ---------- staff side: manage a customer's portal logins ----------

const PortalUserSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().toLowerCase().email(),
  phone: fmtU('phone'),
  password: z.string().min(10, 'Password must be at least 10 characters'),
});

@Controller('customers/:customerId/portal-users')
export class PortalUsersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get() @RequirePermission('customers:view')
  list(@Param('customerId') customerId: string) {
    return this.prisma.user.findMany({
      where: { customerId },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true, email: true, phone: true, active: true, lastLoginAt: true, createdAt: true },
    });
  }

  @Post() @RequirePermission('customers:update')
  async create(@Param('customerId') customerId: string, @ZodBody(PortalUserSchema) b: z.infer<typeof PortalUserSchema>, @CurrentUser() u: AuthUser) {
    const [customer, role] = await Promise.all([
      this.prisma.customer.findUnique({ where: { id: customerId } }),
      this.prisma.role.findUnique({ where: { name: 'Customer' } }),
    ]);
    if (!customer) throw new NotFoundException('Customer not found');
    if (!role) throw new BadRequestException('Customer role missing: run the seed with --sync-roles');
    const user = await this.prisma.user.create({
      data: { name: b.name, email: b.email, phone: b.phone, passwordHash: await bcrypt.hash(b.password, 10), roleId: role.id, customerId },
      select: { id: true, name: true, email: true, phone: true, active: true, lastLoginAt: true, createdAt: true },
    });
    await audit(this.prisma, u.id, 'user', user.id, 'create_portal_user', { customerId });
    return user;
  }

  @Patch(':userId') @RequirePermission('customers:update')
  async update(
    @Param('customerId') customerId: string,
    @Param('userId') userId: string,
    @ZodBody(z.object({ active: z.boolean().optional(), password: z.string().min(10).optional() })) b: { active?: boolean; password?: string },
    @CurrentUser() u: AuthUser,
  ) {
    const target = await this.prisma.user.findFirst({ where: { id: userId, customerId } });
    if (!target) throw new NotFoundException('Portal user not found');
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { active: b.active, passwordHash: b.password ? await bcrypt.hash(b.password, 10) : undefined },
      select: { id: true, name: true, email: true, phone: true, active: true, lastLoginAt: true, createdAt: true },
    });
    await auditChange(this.prisma, u.id, 'user', userId, { active: target.active }, b.active === undefined ? {} : { active: b.active }, 'update_portal_user', b.password ? { passwordReset: true } : undefined);
    return user;
  }
}

@Module({
  imports: [ShipmentsModule, RatesModule, PickupsModule, InvoicesModule, AccountsModule, CrmModule],
  providers: [PortalService, PortalGuard],
  controllers: [PortalController, PortalUsersController, PortalKycController, CustomerKycController],
})
export class PortalModule {}

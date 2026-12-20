import { BadRequestException, Controller, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { audit } from '../common/audit';
import { money } from '../common/money';
import { yymmdd } from '../common/scope';
import { nextNumber } from '../common/sequence';
import { ZodBody, ZodQuery } from '../common/zod';
import { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

// ---------- constants ----------

const CATEGORIES = ['DELAY', 'DAMAGE', 'LOST', 'SHORT_DELIVERY', 'WRONG_DELIVERY', 'PICKUP', 'BILLING', 'CUSTOMS', 'OTHER'] as const;
const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] as const;
const TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED'] as const;
const OPEN_TICKET: (typeof TICKET_STATUSES)[number][] = ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER'];
const INQ_STATUSES = ['NEW', 'CONTACTED', 'QUOTED', 'NEGOTIATION', 'WON', 'LOST'] as const;
const OPEN_INQ: (typeof INQ_STATUSES)[number][] = ['NEW', 'CONTACTED', 'QUOTED', 'NEGOTIATION'];
const SOURCES = ['WALK_IN', 'PHONE', 'WEBSITE', 'EMAIL', 'WHATSAPP', 'REFERRAL', 'EXISTING_CUSTOMER', 'OTHER'] as const;
const MODES = ['CALL', 'VISIT', 'MEETING', 'EMAIL', 'WHATSAPP'] as const;
const TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'DONE', 'CANCELLED'] as const;

/** Hours to resolve a ticket, by priority. */
export const SLA_HOURS: Record<(typeof PRIORITIES)[number], number> = { URGENT: 4, HIGH: 24, MEDIUM: 48, LOW: 72 };
export const slaDue = (from: Date, p: (typeof PRIORITIES)[number]) => new Date(from.getTime() + SLA_HOURS[p] * 3_600_000);

const str = (max: number) => z.string().trim().max(max);
// '' means clear (null); undefined means not sent, so a PATCH leaves the field alone.
const optStr = (max: number) => str(max).optional().nullable().transform((v) => (v === '' ? null : v));
const optEmail = z.string().trim().email().optional().nullable().or(z.literal('')).transform((v) => (v === '' ? null : v));
const csvList = <T extends string>(values: readonly T[]) =>
  z.string().optional().transform((s) => (s ? (s.split(',').filter((x) => (values as readonly string[]).includes(x)) as T[]) : undefined));
const bool = z.enum(['true', 'false']).optional().transform((v) => v === 'true');

const userBrief = { select: { id: true, name: true } } as const;
const startOfDay = (d = new Date()) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const endOfToday = () => new Date(startOfDay().getTime() + 86_400_000);

/** Staff user to assign work to: active and not a customer-portal login. */
async function assertStaff(db: PrismaService, userId: string) {
  const u = await db.user.findUnique({ where: { id: userId }, select: { active: true, customerId: true } });
  if (!u || !u.active || u.customerId) throw new BadRequestException('Assign to an active staff user');
}

// ---------- tickets ----------

const TicketCreate = z.object({
  customerId: z.string().optional(),
  awbNo: z.string().trim().toUpperCase().optional(),
  category: z.enum(CATEGORIES),
  subType: optStr(80),
  priority: z.enum(PRIORITIES).default('MEDIUM'),
  subject: str(200).min(3),
  description: optStr(4000),
  contactName: optStr(120),
  contactPhone: optStr(30),
  contactEmail: optEmail,
  assignedToId: z.string().optional(),
});
const TicketUpdate = z.object({
  status: z.enum(TICKET_STATUSES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  category: z.enum(CATEGORIES).optional(),
  subType: optStr(80),
  assignedToId: z.string().nullable().optional(),
  resolution: optStr(4000),
});
const TicketList = z.object({
  status: csvList(TICKET_STATUSES),
  category: z.enum(CATEGORIES).optional(),
  priority: z.enum(PRIORITIES).optional(),
  assignedToId: z.string().optional(),
  customerId: z.string().optional(),
  mine: bool,
  overdue: bool,
  unassigned: bool,
  q: z.string().trim().optional(),
});
const CommentSchema = z.object({ body: str(4000).min(1), internal: z.boolean().default(false) });

@Injectable()
export class TicketsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Portal users see only their own company's tickets. */
  private scope(user: AuthUser): Prisma.TicketWhereInput {
    return user.customerId ? { customerId: user.customerId } : {};
  }

  async create(b: z.infer<typeof TicketCreate>, user: AuthUser) {
    let customerId = user.customerId ?? b.customerId ?? null;
    let shipmentId: string | null = null;
    if (b.awbNo) {
      const s = await this.prisma.shipment.findFirst({ where: { OR: [{ awbNo: b.awbNo }, { forwardingNo: b.awbNo }] }, select: { id: true, customerId: true } });
      if (!s || (user.customerId && s.customerId !== user.customerId)) throw new BadRequestException(`AWB ${b.awbNo} not found`);
      if (customerId && customerId !== s.customerId) throw new BadRequestException('This AWB belongs to another customer');
      customerId = s.customerId;
      shipmentId = s.id;
    }
    if (b.assignedToId) {
      if (user.customerId) throw new ForbiddenException();
      await assertStaff(this.prisma, b.assignedToId);
    }
    const now = new Date();
    const t = await this.prisma.$transaction(async (tx) => {
      const ticketNo = await nextNumber(tx, `TK${yymmdd()}`, 3);
      return tx.ticket.create({
        data: {
          ticketNo, customerId, shipmentId, category: b.category, subType: b.subType, priority: b.priority, subject: b.subject,
          description: b.description, contactName: b.contactName, contactPhone: b.contactPhone, contactEmail: b.contactEmail,
          assignedToId: b.assignedToId, dueAt: slaDue(now, b.priority), createdById: user.id,
          comments: { create: { userId: user.id, userName: user.name, body: 'Ticket opened', system: true } },
        },
      });
    });
    await audit(this.prisma, user.id, 'ticket', t.id, 'create');
    return this.get(t.id, user);
  }

  async list(q: z.infer<typeof TicketList>, user: AuthUser) {
    const now = new Date();
    const where: Prisma.TicketWhereInput = {
      AND: [
        this.scope(user),
        q.status ? { status: { in: q.status } } : {},
        q.category ? { category: q.category } : {},
        q.priority ? { priority: q.priority } : {},
        q.customerId ? { customerId: q.customerId } : {},
        q.assignedToId ? { assignedToId: q.assignedToId } : {},
        q.mine ? { assignedToId: user.id } : {},
        q.unassigned ? { assignedToId: null } : {},
        q.overdue ? { dueAt: { lt: now }, status: { in: OPEN_TICKET } } : {},
        q.q
          ? { OR: [{ ticketNo: { contains: q.q, mode: 'insensitive' } }, { subject: { contains: q.q, mode: 'insensitive' } }, { shipment: { awbNo: { contains: q.q.toUpperCase() } } }, { customer: { name: { contains: q.q, mode: 'insensitive' } } }] }
          : {},
      ],
    };
    const items = await this.prisma.ticket.findMany({
      where,
      orderBy: [{ dueAt: 'asc' }],
      take: 500,
      include: { customer: { select: { id: true, code: true, name: true } }, shipment: { select: { awbNo: true } }, assignedTo: userBrief, _count: { select: { comments: true } } },
    });
    return items.map((t) => ({ ...t, overdue: OPEN_TICKET.includes(t.status as any) && t.dueAt < now }));
  }

  async get(id: string, user: AuthUser) {
    const t = await this.prisma.ticket.findFirst({
      where: { AND: [{ OR: [{ id }, { ticketNo: id }] }, this.scope(user)] },
      include: {
        customer: { select: { id: true, code: true, name: true, phone: true, email: true } },
        shipment: { select: { id: true, awbNo: true, status: true, destCountry: true, destCity: true, forwardingNo: true, bookingDate: true } },
        assignedTo: userBrief,
        comments: { where: user.customerId ? { internal: false } : {}, orderBy: { createdAt: 'asc' } },
        followUps: user.customerId ? false : { orderBy: { dueAt: 'asc' }, include: { assignedTo: userBrief } },
      },
    });
    if (!t) throw new NotFoundException('Ticket not found');
    return { ...t, overdue: OPEN_TICKET.includes(t.status as any) && t.dueAt < new Date() };
  }

  async update(id: string, b: z.infer<typeof TicketUpdate>, user: AuthUser) {
    const t = await this.get(id, user);
    const data: Prisma.TicketUncheckedUpdateInput = {};
    const notes: string[] = [];
    if (b.assignedToId !== undefined && b.assignedToId !== t.assignedToId) {
      let name = 'nobody';
      if (b.assignedToId) {
        await assertStaff(this.prisma, b.assignedToId);
        name = (await this.prisma.user.findUnique({ where: { id: b.assignedToId }, select: { name: true } }))!.name;
      }
      data.assignedToId = b.assignedToId;
      notes.push(`Assigned to ${name}`);
      if (t.status === 'OPEN' && b.assignedToId && !b.status) data.status = 'IN_PROGRESS';
    }
    if (b.priority && b.priority !== t.priority) {
      data.priority = b.priority;
      data.dueAt = slaDue(t.createdAt, b.priority);
      notes.push(`Priority ${t.priority} → ${b.priority}`);
    }
    if (b.category && b.category !== t.category) { data.category = b.category; notes.push(`Category ${t.category} → ${b.category}`); }
    if (b.subType !== undefined && b.subType !== t.subType) data.subType = b.subType;
    if (b.resolution !== undefined) data.resolution = b.resolution;
    if (b.status && b.status !== t.status) {
      const resolution = b.resolution ?? t.resolution;
      if ((b.status === 'RESOLVED' || b.status === 'CLOSED') && !resolution) throw new BadRequestException('Write the resolution before resolving or closing');
      data.status = b.status;
      if (b.status === 'RESOLVED') data.resolvedAt = new Date();
      if (b.status === 'CLOSED') { data.closedAt = new Date(); data.resolvedAt = t.resolvedAt ?? new Date(); }
      if (OPEN_TICKET.includes(b.status as any)) { data.resolvedAt = null; data.closedAt = null; }
      notes.push(`Status ${t.status.replace(/_/g, ' ')} → ${b.status.replace(/_/g, ' ')}`);
    }
    if (!Object.keys(data).length) return t;
    await this.prisma.ticket.update({
      where: { id: t.id },
      data: { ...data, comments: notes.length ? { create: { userId: user.id, userName: user.name, body: notes.join(' · '), system: true } } : undefined },
    });
    await audit(this.prisma, user.id, 'ticket', t.id, 'update', b);
    return this.get(t.id, user);
  }

  async comment(id: string, b: z.infer<typeof CommentSchema>, user: AuthUser) {
    const t = await this.get(id, user);
    if (user.customerId && b.internal) throw new ForbiddenException();
    await this.prisma.ticketComment.create({ data: { ticketId: t.id, userId: user.id, userName: user.name, body: b.body, internal: b.internal } });
    // The customer answered: back to the team.
    if (user.customerId && t.status === 'WAITING_CUSTOMER') await this.prisma.ticket.update({ where: { id: t.id }, data: { status: 'IN_PROGRESS' } });
    return this.get(t.id, user);
  }
}

@Controller('tickets')
export class TicketsController {
  constructor(private readonly svc: TicketsService) {}
  @Get() @RequirePermission('crm:view')
  list(@ZodQuery(TicketList) q: z.infer<typeof TicketList>, @CurrentUser() u: AuthUser) { return this.svc.list(q, u); }
  @Post() @RequirePermission('crm:create')
  create(@ZodBody(TicketCreate) b: z.infer<typeof TicketCreate>, @CurrentUser() u: AuthUser) { return this.svc.create(b, u); }
  @Get(':id') @RequirePermission('crm:view')
  get(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.get(id, u); }
  @Patch(':id') @RequirePermission('crm:update')
  update(@Param('id') id: string, @ZodBody(TicketUpdate) b: z.infer<typeof TicketUpdate>, @CurrentUser() u: AuthUser) { return this.svc.update(id, b, u); }
  @Post(':id/comments') @RequirePermission('crm:view')
  comment(@Param('id') id: string, @ZodBody(CommentSchema) b: z.infer<typeof CommentSchema>, @CurrentUser() u: AuthUser) { return this.svc.comment(id, b, u); }
}

// ---------- inquiries ----------

const country = z.string().trim().length(2).toUpperCase();
const InquiryFields = z.object({
  source: z.enum(SOURCES),
  companyName: str(160).min(1),
  contactName: str(120).min(1),
  phone: str(30).min(5),
  email: optEmail,
  city: optStr(80),
  state: optStr(80),
  requirement: optStr(4000),
  destinations: z.array(country),
  monthlyShipments: z.coerce.number().int().min(0).optional().nullable(),
  monthlyWeightKg: z.coerce.number().min(0).optional().nullable(),
  expectedRevenue: z.coerce.number().min(0).optional().nullable(),
  assignedToId: z.string().optional().nullable(),
});
const InquiryCreate = InquiryFields.extend({ source: z.enum(SOURCES).default('PHONE'), destinations: z.array(country).default([]) });
// No defaults here: a PATCH must not reset fields it doesn't send.
const InquiryUpdate = InquiryFields.partial().extend({
  status: z.enum(INQ_STATUSES).optional(),
  quotedNote: optStr(2000),
  lostReason: optStr(500),
});
const InquiryList = z.object({ status: csvList(INQ_STATUSES), assignedToId: z.string().optional(), mine: bool, q: z.string().trim().optional() });
const ConvertSchema = z.object({
  code: z.string().trim().min(1).max(40).transform((s) => s.toUpperCase()),
  billingCompanyId: z.string().optional(),
  creditLimit: z.coerce.number().min(0).default(0),
  gstin: optStr(20),
  address: optStr(500),
});

@Injectable()
export class InquiriesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(b: z.infer<typeof InquiryCreate>, user: AuthUser) {
    if (b.assignedToId) await assertStaff(this.prisma, b.assignedToId);
    const inq = await this.prisma.$transaction(async (tx) => {
      const inquiryNo = await nextNumber(tx, `IQ${yymmdd()}`, 3);
      return tx.inquiry.create({ data: { ...b, assignedToId: b.assignedToId ?? user.id, inquiryNo, createdById: user.id } });
    });
    await audit(this.prisma, user.id, 'inquiry', inq.id, 'create');
    return this.get(inq.id);
  }

  list(q: z.infer<typeof InquiryList>, user: AuthUser) {
    return this.prisma.inquiry.findMany({
      where: {
        status: q.status ? { in: q.status } : undefined,
        assignedToId: q.mine ? user.id : q.assignedToId,
        OR: q.q ? [{ companyName: { contains: q.q, mode: 'insensitive' } }, { contactName: { contains: q.q, mode: 'insensitive' } }, { phone: { contains: q.q } }, { inquiryNo: { contains: q.q, mode: 'insensitive' } }] : undefined,
      },
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: {
        assignedTo: userBrief,
        customer: { select: { id: true, code: true } },
        followUps: { where: { doneAt: null }, orderBy: { dueAt: 'asc' }, take: 1, select: { dueAt: true, mode: true } },
      },
    });
  }

  async get(id: string) {
    const inq = await this.prisma.inquiry.findFirst({
      where: { OR: [{ id }, { inquiryNo: id }] },
      include: { assignedTo: userBrief, customer: { select: { id: true, code: true, name: true } }, followUps: { orderBy: { dueAt: 'desc' }, include: { assignedTo: userBrief } } },
    });
    if (!inq) throw new NotFoundException('Inquiry not found');
    return inq;
  }

  async update(id: string, b: z.infer<typeof InquiryUpdate>, user: AuthUser) {
    const inq = await this.get(id);
    if (inq.status === 'WON') throw new BadRequestException('This inquiry is already converted to a customer');
    if (b.status === 'WON') throw new BadRequestException('Use "Convert to customer" to mark an inquiry won');
    if (b.status === 'LOST' && !(b.lostReason ?? inq.lostReason)) throw new BadRequestException('Give the reason it was lost');
    if (b.assignedToId) await assertStaff(this.prisma, b.assignedToId);
    await this.prisma.inquiry.update({ where: { id: inq.id }, data: b as Prisma.InquiryUncheckedUpdateInput });
    await audit(this.prisma, user.id, 'inquiry', inq.id, 'update', b);
    return this.get(inq.id);
  }

  /** Won: creates the customer master from the inquiry. */
  async convert(id: string, b: z.infer<typeof ConvertSchema>, user: AuthUser) {
    const inq = await this.get(id);
    if (inq.customerId) throw new BadRequestException('Already converted');
    if (await this.prisma.customer.findUnique({ where: { code: b.code } })) throw new BadRequestException(`Customer code ${b.code} is taken`);
    const billingCompanyId = b.billingCompanyId ?? (await this.prisma.company.findFirst({ where: { active: true }, orderBy: { createdAt: 'asc' } }))?.id;
    const customer = await this.prisma.$transaction(async (tx) => {
      const c = await tx.customer.create({
        data: {
          code: b.code, name: inq.companyName, contactPerson: inq.contactName, phone: inq.phone, email: inq.email, city: inq.city, state: inq.state,
          gstin: b.gstin, address: b.address, creditLimit: money(b.creditLimit), billingCompanyId,
        },
      });
      await tx.inquiry.update({ where: { id: inq.id }, data: { status: 'WON', customerId: c.id, convertedAt: new Date() } });
      // Open follow-ups move to the new customer.
      await tx.followUp.updateMany({ where: { inquiryId: inq.id, doneAt: null }, data: { customerId: c.id } });
      return c;
    });
    await audit(this.prisma, user.id, 'inquiry', inq.id, 'convert', { customerId: customer.id });
    return { inquiry: await this.get(inq.id), customer };
  }
}

@Controller('inquiries')
export class InquiriesController {
  constructor(private readonly svc: InquiriesService) {}
  @Get() @RequirePermission('crm:view')
  list(@ZodQuery(InquiryList) q: z.infer<typeof InquiryList>, @CurrentUser() u: AuthUser) { return this.svc.list(q, u); }
  @Post() @RequirePermission('crm:create')
  create(@ZodBody(InquiryCreate) b: z.infer<typeof InquiryCreate>, @CurrentUser() u: AuthUser) { return this.svc.create(b, u); }
  @Get(':id') @RequirePermission('crm:view')
  get(@Param('id') id: string) { return this.svc.get(id); }
  @Patch(':id') @RequirePermission('crm:update')
  update(@Param('id') id: string, @ZodBody(InquiryUpdate) b: z.infer<typeof InquiryUpdate>, @CurrentUser() u: AuthUser) { return this.svc.update(id, b, u); }
  @Post(':id/convert') @RequirePermission('customers:create')
  convert(@Param('id') id: string, @ZodBody(ConvertSchema) b: z.infer<typeof ConvertSchema>, @CurrentUser() u: AuthUser) { return this.svc.convert(id, b, u); }
}

// ---------- follow-ups ----------

const FollowUpCreate = z
  .object({
    inquiryId: z.string().optional(),
    customerId: z.string().optional(),
    ticketId: z.string().optional(),
    dueAt: z.coerce.date(),
    mode: z.enum(MODES).default('CALL'),
    purpose: str(300).min(2),
    assignedToId: z.string().optional(),
  })
  .refine((b) => b.inquiryId || b.customerId || b.ticketId, { message: 'Link the follow-up to an inquiry, customer or ticket' });
const FollowUpDone = z.object({
  outcome: str(2000).min(2),
  next: z.object({ dueAt: z.coerce.date(), mode: z.enum(MODES).default('CALL'), purpose: str(300).min(2) }).optional(),
});
const FollowUpList = z.object({
  when: z.enum(['overdue', 'today', 'upcoming', 'open', 'done']).optional(),
  mine: bool,
  assignedToId: z.string().optional(),
  inquiryId: z.string().optional(),
  customerId: z.string().optional(),
  ticketId: z.string().optional(),
});

/** Can this user touch work assigned to someone else? */
const manages = (user: AuthUser) => hasPermission(user.permissions, 'crm:update');

@Injectable()
export class FollowUpsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(b: z.infer<typeof FollowUpCreate>, user: AuthUser) {
    const assignedToId = b.assignedToId ?? user.id;
    if (assignedToId !== user.id) {
      if (!manages(user)) throw new ForbiddenException('You can only plan follow-ups for yourself');
      await assertStaff(this.prisma, assignedToId);
    }
    // A NEW lead becomes CONTACTED when its first follow-up is marked done, not here.
    return this.prisma.followUp.create({ data: { ...b, assignedToId, createdById: user.id } });
  }

  list(q: z.infer<typeof FollowUpList>, user: AuthUser) {
    const now = new Date();
    const when: Record<string, Prisma.FollowUpWhereInput> = {
      overdue: { doneAt: null, dueAt: { lt: startOfDay() } },
      today: { doneAt: null, dueAt: { gte: startOfDay(), lt: endOfToday() } },
      upcoming: { doneAt: null, dueAt: { gte: endOfToday() } },
      open: { doneAt: null },
      done: { doneAt: { not: null } },
    };
    // People without crm:update only see their own.
    const owner = q.mine || !manages(user) ? user.id : q.assignedToId;
    return this.prisma.followUp.findMany({
      where: { AND: [q.when ? when[q.when] : {}, { assignedToId: owner, inquiryId: q.inquiryId, customerId: q.customerId, ticketId: q.ticketId }] },
      orderBy: q.when === 'done' ? { doneAt: 'desc' } : { dueAt: 'asc' },
      take: 500,
      include: {
        assignedTo: userBrief,
        inquiry: { select: { id: true, inquiryNo: true, companyName: true, phone: true, status: true } },
        customer: { select: { id: true, code: true, name: true, phone: true } },
        ticket: { select: { id: true, ticketNo: true, subject: true } },
      },
    }).then((rows) => rows.map((r) => ({ ...r, overdue: !r.doneAt && r.dueAt < now })));
  }

  async done(id: string, b: z.infer<typeof FollowUpDone>, user: AuthUser) {
    const f = await this.prisma.followUp.findUnique({ where: { id }, include: { inquiry: { select: { status: true } } } });
    if (!f) throw new NotFoundException('Follow-up not found');
    if (f.assignedToId !== user.id && !manages(user)) throw new ForbiddenException('This follow-up is assigned to someone else');
    if (f.doneAt) throw new BadRequestException('Already done');
    await this.prisma.$transaction(async (tx) => {
      await tx.followUp.update({ where: { id }, data: { doneAt: new Date(), outcome: b.outcome } });
      if (f.inquiryId && f.inquiry?.status === 'NEW') await tx.inquiry.update({ where: { id: f.inquiryId }, data: { status: 'CONTACTED' } });
      if (b.next) {
        await tx.followUp.create({
          data: { inquiryId: f.inquiryId, customerId: f.customerId, ticketId: f.ticketId, assignedToId: f.assignedToId, createdById: user.id, ...b.next },
        });
      }
    });
    return this.prisma.followUp.findUnique({ where: { id } });
  }
}

@Controller('follow-ups')
export class FollowUpsController {
  constructor(private readonly svc: FollowUpsService) {}
  @Get() @RequirePermission('crm:view')
  list(@ZodQuery(FollowUpList) q: z.infer<typeof FollowUpList>, @CurrentUser() u: AuthUser) { return this.svc.list(q, u); }
  @Post() @RequirePermission('crm:create')
  create(@ZodBody(FollowUpCreate) b: z.infer<typeof FollowUpCreate>, @CurrentUser() u: AuthUser) { return this.svc.create(b, u); }
  @Post(':id/done') @RequirePermission('crm:view')
  done(@Param('id') id: string, @ZodBody(FollowUpDone) b: z.infer<typeof FollowUpDone>, @CurrentUser() u: AuthUser) { return this.svc.done(id, b, u); }
}

// ---------- tasks ----------

const TaskCreate = z.object({
  title: str(200).min(2),
  description: optStr(4000),
  priority: z.enum(PRIORITIES).default('MEDIUM'),
  dueAt: z.coerce.date().optional().nullable(),
  assignedToId: z.string().optional(),
});
const TaskUpdate = TaskCreate.partial().extend({ status: z.enum(TASK_STATUSES).optional() });
const TaskList = z.object({ status: csvList(TASK_STATUSES), mine: bool, assignedToId: z.string().optional(), createdByMe: bool });

@Injectable()
export class TasksService {
  constructor(private readonly prisma: PrismaService) {}

  async create(b: z.infer<typeof TaskCreate>, user: AuthUser) {
    const assignedToId = b.assignedToId ?? user.id;
    if (assignedToId !== user.id) await assertStaff(this.prisma, assignedToId);
    return this.prisma.task.create({ data: { ...b, assignedToId, createdById: user.id }, include: { assignedTo: userBrief } });
  }

  list(q: z.infer<typeof TaskList>, user: AuthUser) {
    const now = new Date();
    // Without crm:update you see tasks given to you or by you.
    const who: Prisma.TaskWhereInput = q.mine
      ? { assignedToId: user.id }
      : q.createdByMe
        ? { createdById: user.id }
        : !manages(user)
          ? { OR: [{ assignedToId: user.id }, { createdById: user.id }] }
          : q.assignedToId ? { assignedToId: q.assignedToId } : {};
    return this.prisma.task
      .findMany({
        where: { AND: [who, q.status ? { status: { in: q.status } } : {}] },
        orderBy: [{ status: 'asc' }, { dueAt: { sort: 'asc', nulls: 'last' } }],
        take: 500,
        include: { assignedTo: userBrief },
      })
      .then((rows) => rows.map((t) => ({ ...t, overdue: !!t.dueAt && t.dueAt < now && (t.status === 'TODO' || t.status === 'IN_PROGRESS') })));
  }

  async update(id: string, b: z.infer<typeof TaskUpdate>, user: AuthUser) {
    const t = await this.prisma.task.findUnique({ where: { id } });
    if (!t) throw new NotFoundException('Task not found');
    if (t.assignedToId !== user.id && t.createdById !== user.id && !manages(user)) throw new ForbiddenException('Not your task');
    if (b.assignedToId && b.assignedToId !== t.assignedToId) await assertStaff(this.prisma, b.assignedToId);
    const doneAt = b.status === 'DONE' ? (t.doneAt ?? new Date()) : b.status ? null : undefined;
    return this.prisma.task.update({ where: { id }, data: { ...b, doneAt }, include: { assignedTo: userBrief } });
  }
}

@Controller('tasks')
export class TasksController {
  constructor(private readonly svc: TasksService) {}
  @Get() @RequirePermission('crm:view')
  list(@ZodQuery(TaskList) q: z.infer<typeof TaskList>, @CurrentUser() u: AuthUser) { return this.svc.list(q, u); }
  @Post() @RequirePermission('crm:create')
  create(@ZodBody(TaskCreate) b: z.infer<typeof TaskCreate>, @CurrentUser() u: AuthUser) { return this.svc.create(b, u); }
  @Patch(':id') @RequirePermission('crm:view')
  update(@Param('id') id: string, @ZodBody(TaskUpdate) b: z.infer<typeof TaskUpdate>, @CurrentUser() u: AuthUser) { return this.svc.update(id, b, u); }
}

// ---------- dashboard ----------

@Controller('crm')
export class CrmController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('summary') @RequirePermission('crm:view')
  async summary(@CurrentUser() user: AuthUser) {
    const now = new Date();
    const since90 = new Date(now.getTime() - 90 * 86_400_000);
    const since30 = new Date(now.getTime() - 30 * 86_400_000);
    const scope: Prisma.TicketWhereInput = user.customerId ? { customerId: user.customerId } : {};
    const [byStatus, overdue, unassigned, mineOpen, byCategory, pipeline, won, lost, fuToday, fuOverdue, tasksOpen, tasksOverdue] = await Promise.all([
      this.prisma.ticket.groupBy({ by: ['status'], where: scope, _count: true }),
      this.prisma.ticket.count({ where: { ...scope, status: { in: OPEN_TICKET }, dueAt: { lt: now } } }),
      this.prisma.ticket.count({ where: { ...scope, status: { in: OPEN_TICKET }, assignedToId: null } }),
      this.prisma.ticket.count({ where: { status: { in: OPEN_TICKET }, assignedToId: user.id } }),
      this.prisma.ticket.groupBy({ by: ['category'], where: { ...scope, createdAt: { gte: since30 } }, _count: true }),
      this.prisma.inquiry.groupBy({ by: ['status'], where: { status: { in: OPEN_INQ } }, _count: true, _sum: { expectedRevenue: true } }),
      this.prisma.inquiry.count({ where: { status: 'WON', updatedAt: { gte: since90 } } }),
      this.prisma.inquiry.count({ where: { status: 'LOST', updatedAt: { gte: since90 } } }),
      this.prisma.followUp.count({ where: { assignedToId: user.id, doneAt: null, dueAt: { gte: startOfDay(), lt: endOfToday() } } }),
      this.prisma.followUp.count({ where: { assignedToId: user.id, doneAt: null, dueAt: { lt: startOfDay() } } }),
      this.prisma.task.count({ where: { assignedToId: user.id, status: { in: ['TODO', 'IN_PROGRESS'] } } }),
      this.prisma.task.count({ where: { assignedToId: user.id, status: { in: ['TODO', 'IN_PROGRESS'] }, dueAt: { lt: now } } }),
    ]);
    const count = (rows: { _count: number }[]) => rows.reduce((s, r) => s + r._count, 0);
    return {
      tickets: {
        byStatus: Object.fromEntries(TICKET_STATUSES.map((s) => [s, byStatus.find((r) => r.status === s)?._count ?? 0])),
        open: count(byStatus.filter((r) => OPEN_TICKET.includes(r.status as any))),
        overdue, unassigned, mineOpen,
        last30ByCategory: Object.fromEntries(byCategory.map((r) => [r.category, r._count])),
      },
      inquiries: {
        byStage: Object.fromEntries(OPEN_INQ.map((s) => [s, pipeline.find((r) => r.status === s)?._count ?? 0])),
        pipelineValue: money(pipeline.reduce((s, r) => s + Number(r._sum.expectedRevenue ?? 0), 0)),
        won90: won, lost90: lost,
        conversionRate90: won + lost ? Math.round((won / (won + lost)) * 100) : null,
      },
      followUps: { today: fuToday, overdue: fuOverdue },
      tasks: { open: tasksOpen, overdue: tasksOverdue },
    };
  }
}

@Module({
  providers: [TicketsService, InquiriesService, FollowUpsService, TasksService],
  controllers: [TicketsController, InquiriesController, FollowUpsController, TasksController, CrmController],
  exports: [TicketsService],
})
export class CrmModule {}

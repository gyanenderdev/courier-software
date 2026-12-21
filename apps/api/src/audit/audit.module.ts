import { Controller, ForbiddenException, Get, Injectable, Module, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { Changes, diff } from '../common/audit';
import { csvCell } from '../common/csv';
import { PageQuery, pageArgs } from '../common/pagination';
import { ZodQuery } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { istRange } from '../reports/aggregate';

/**
 * Read side of the audit log: one record's history, and the full log with
 * filters. There is no write or delete here; rows only come from audit().
 */

/** Which permission module a history entity belongs to (its "<module>:history" right). */
export function moduleOf(entity: string): string | null {
  if (entity.startsWith('master:')) return 'masters';
  const map: Record<string, string> = {
    shipment: 'awb', customer: 'customers', addressBook: 'customers', vendor: 'vendors', vendor_note: 'vendors', service: 'services',
    hub: 'hubs', company: 'companies', invoice_series: 'companies', zone: 'zones', user: 'users', role: 'roles',
    contract: 'contracts', chargeMaster: 'contracts', fsc: 'contracts', weightRule: 'contracts', spot_rate: 'contracts',
    invoice: 'invoice', 'custom-invoice': 'invoice', irn_generate: 'invoice', irn_cancel: 'invoice',
    manifest: 'manifest', bag: 'manifest', customer_manifest: 'manifest', pickup: 'pickup', drs: 'drs', transfer: 'transfer',
    receipt: 'accounts', refund: 'accounts', bank_account: 'accounts', bank_transfer: 'accounts', opening_balance: 'accounts', field_cash: 'accounts', note: 'accounts',
    purchase_bill: 'purchase', vendor_payment: 'purchase', vendor_cost_import: 'purchase', vendor_comparison: 'purchase',
    inquiry: 'crm', ticket: 'crm', notification: 'notifications', notification_template: 'notifications',
    customs: 'customs', 'customs-batch': 'customs', saved_report: 'reports', pincode: 'hubs',
  };
  return map[entity] ?? null;
}

const LABELS: Record<string, string> = {
  shipment: 'AWB', customer: 'Customer', vendor: 'Vendor', service: 'Service', hub: 'Hub', company: 'Company', invoice_series: 'Invoice range',
  zone: 'Zone', user: 'User', contract: 'Rate contract', 'custom-invoice': 'Custom invoice', field_cash: 'Field cash', invoice: 'Invoice', manifest: 'Manifest',
};
export const entityLabel = (e: string) => LABELS[e] ?? (e.startsWith('master:') ? `Master: ${e.slice(7)}` : e.replace(/[_-]/g, ' ').replace(/^\w/, (c) => c.toUpperCase()));

type Row = { id: string; userId: string | null; entity: string; entityId: string; action: string; data: unknown; createdAt: Date };

/** One log row in a single shape: field changes, or the created / deleted record, plus any other details. */
export function normalize(r: Row) {
  const d = (r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {}) as Record<string, unknown>;
  let changes: Changes | null = (d.changes as Changes) ?? null;
  // Older rows kept { before, after } or { _before, _after }
  if (!changes && d.before && d.after) changes = diff(d.before, d.after);
  if (!changes && d._before && d._after) changes = diff(d._before, d._after);
  const skip = new Set(['changes', 'before', 'after', '_before', '_after', 'created', 'deleted']);
  const details = Object.fromEntries(Object.entries(d).filter(([k]) => !skip.has(k)));
  return {
    id: r.id, at: r.createdAt, userId: r.userId, entity: r.entity, entityLabel: entityLabel(r.entity), entityId: r.entityId, action: r.action,
    changes: changes ? Object.entries(changes).map(([field, c]) => ({ field, from: c.from, to: c.to })) : [],
    created: (d.created as Record<string, unknown>) ?? null,
    deleted: (d.deleted as Record<string, unknown>) ?? null,
    details: Object.keys(details).length ? details : null,
  };
}

const LogQuery = PageQuery.extend({
  userId: z.string().optional(), entity: z.string().optional(), entityId: z.string().optional(), action: z.string().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: z.string().trim().max(80).optional(),
});
type LogQ = z.infer<typeof LogQuery>;

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /** Readable names for the records in a page of rows (AWB no., customer code...). */
  private async labels(rows: Row[]) {
    const ids = (e: string) => [...new Set(rows.filter((r) => r.entity === e).map((r) => r.entityId))];
    const out = new Map<string, string>();
    const put = (e: string, list: { id: string; label: string }[]) => list.forEach((x) => out.set(`${e}:${x.id}`, x.label));
    const p = this.prisma;
    const cn = (x: { id: string; code: string; name: string }) => ({ id: x.id, label: `${x.code} · ${x.name}` });
    await Promise.all([
      p.shipment.findMany({ where: { id: { in: ids('shipment') } }, select: { id: true, awbNo: true } }).then((l) => put('shipment', l.map((x) => ({ id: x.id, label: x.awbNo })))),
      p.customer.findMany({ where: { id: { in: ids('customer') } }, select: { id: true, code: true, name: true } }).then((l) => put('customer', l.map(cn))),
      p.vendor.findMany({ where: { id: { in: ids('vendor') } }, select: { id: true, code: true, name: true } }).then((l) => put('vendor', l.map(cn))),
      p.service.findMany({ where: { id: { in: ids('service') } }, select: { id: true, code: true, name: true } }).then((l) => put('service', l.map(cn))),
      p.hub.findMany({ where: { id: { in: ids('hub') } }, select: { id: true, code: true, name: true } }).then((l) => put('hub', l.map(cn))),
      p.company.findMany({ where: { id: { in: ids('company') } }, select: { id: true, code: true, name: true } }).then((l) => put('company', l.map(cn))),
      p.zone.findMany({ where: { id: { in: ids('zone') } }, select: { id: true, code: true, name: true } }).then((l) => put('zone', l.map(cn))),
      p.user.findMany({ where: { id: { in: ids('user') } }, select: { id: true, name: true, email: true } }).then((l) => put('user', l.map((x) => ({ id: x.id, label: `${x.name} (${x.email})` })))),
      p.masterRecord.findMany({ where: { id: { in: [...new Set(rows.filter((r) => r.entity.startsWith('master:') || r.entity === 'custom-invoice').map((r) => r.entityId))] } }, select: { id: true, code: true, name: true } })
        .then((l) => l.forEach((x) => rows.filter((r) => r.entityId === x.id).forEach((r) => out.set(`${r.entity}:${x.id}`, x.code ? `${x.code} · ${x.name}` : x.name)))),
    ]);
    return out;
  }

  private async withNames(rows: Row[]) {
    const userIds = [...new Set(rows.map((r) => r.userId).filter(Boolean) as string[])];
    const [users, labels] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, name: true } }),
      this.labels(rows),
    ]);
    const names = new Map(users.map((u) => [u.id, u.name]));
    return rows.map((r) => {
      const n = normalize(r);
      // a deleted record has no row left: name it from its saved copy
      const del = n.deleted as { code?: string; name?: string; awbNo?: string } | null;
      const fallback = del ? [del.awbNo ?? del.code, del.name].filter(Boolean).join(' · ') : '';
      return { ...n, by: r.userId ? names.get(r.userId) ?? 'Unknown user' : 'System', record: labels.get(`${r.entity}:${r.entityId}`) ?? (fallback || r.entityId) };
    });
  }

  canSee(user: AuthUser, entity: string) {
    if (user.customerId) return false;
    if (hasPermission(user.permissions, 'audit:view')) return true;
    const m = moduleOf(entity);
    return !!m && hasPermission(user.permissions, `${m}:history`);
  }

  async record(entity: string, entityId: string, user: AuthUser) {
    if (!this.canSee(user, entity)) throw new ForbiddenException(`Missing permission: ${moduleOf(entity) ?? 'audit'}:history`);
    // a service or vendor history also shows its settings / switches / API mapping rows (same entity)
    const rows = await this.prisma.auditLog.findMany({ where: { entity, entityId }, orderBy: { createdAt: 'desc' }, take: 500 });
    return { entity, entityLabel: entityLabel(entity), entityId, rows: await this.withNames(rows) };
  }

  private where(q: LogQ) {
    return {
      ...(q.userId ? { userId: q.userId } : {}),
      ...(q.entity ? (q.entity === 'master' ? { entity: { startsWith: 'master:' } } : { entity: q.entity }) : {}),
      ...(q.entityId ? { entityId: q.entityId } : {}),
      ...(q.action ? { action: q.action } : {}),
      ...(q.from || q.to ? { createdAt: istRange(q.from ?? '2000-01-01', q.to ?? '2999-12-31') } : {}),
    };
  }

  async list(q: LogQ) {
    let where: Record<string, unknown> = this.where(q);
    // search by AWB / code: find matching record ids first
    if (q.q) {
      const t = q.q.trim();
      const [ships, custs, vens, svcs, masters] = await Promise.all([
        this.prisma.shipment.findMany({ where: { awbNo: t.toUpperCase() }, select: { id: true } }),
        this.prisma.customer.findMany({ where: { code: t.toUpperCase() }, select: { id: true } }),
        this.prisma.vendor.findMany({ where: { code: t.toUpperCase() }, select: { id: true } }),
        this.prisma.service.findMany({ where: { code: t.toUpperCase() }, select: { id: true } }),
        this.prisma.masterRecord.findMany({ where: { code: t.toUpperCase() }, select: { id: true } }),
      ]);
      const ids = [...ships, ...custs, ...vens, ...svcs, ...masters].map((x) => x.id);
      where = { ...where, entityId: { in: [...ids, t] } };
    }
    const [total, rows] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, ...pageArgs(q) }),
    ]);
    return { total, page: q.page, pageSize: q.pageSize, items: await this.withNames(rows) };
  }

  async options() {
    const [entities, actions, users] = await Promise.all([
      this.prisma.auditLog.groupBy({ by: ['entity'], _count: { _all: true } }),
      this.prisma.auditLog.groupBy({ by: ['action'], _count: { _all: true } }),
      this.prisma.user.findMany({ where: { customerId: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
    ]);
    const ents = new Map<string, number>();
    for (const e of entities) {
      const key = e.entity.startsWith('master:') ? 'master' : e.entity;
      ents.set(key, (ents.get(key) ?? 0) + e._count._all);
    }
    return {
      entities: [...ents].map(([value, count]) => ({ value, label: value === 'master' ? 'Other masters' : entityLabel(value), count })).sort((a, b) => a.label.localeCompare(b.label)),
      actions: actions.map((a) => a.action).sort(),
      users,
    };
  }

  async csv(q: LogQ) {
    const res = await this.list({ ...q, page: 1, pageSize: 500 });
    const show = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
    const lines = [['Date (IST)', 'User', 'Module', 'Record', 'Action', 'Field', 'Old value', 'New value'].map(csvCell).join(',')];
    for (const r of res.items) {
      const at = new Date(new Date(r.at).getTime() + 330 * 60_000).toISOString().slice(0, 19).replace('T', ' ');
      const base = [at, r.by, r.entityLabel, r.record, r.action];
      if (r.changes.length) for (const c of r.changes) lines.push([...base, c.field, show(c.from), show(c.to)].map(csvCell).join(','));
      else lines.push([...base, '', r.deleted ? show(r.deleted) : '', r.created ? show(r.created) : show(r.details)].map(csvCell).join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }
}

@Controller('audit')
export class AuditController {
  constructor(private readonly svc: AuditService) {}

  @Get() @RequirePermission('audit:view')
  list(@ZodQuery(LogQuery) q: LogQ) {
    return this.svc.list(q);
  }

  @Get('options') @RequirePermission('audit:view')
  options() {
    return this.svc.options();
  }

  @Get('export.csv') @RequirePermission('audit:view')
  async csv(@ZodQuery(LogQuery) q: LogQ, @Res() res: Response) {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="audit-log.csv"');
    res.send('\uFEFF' + (await this.svc.csv(q)));
  }

  /** History of one record. Needs "<module>:history" (or audit:view); checked inside. */
  @Get(':entity/:id')
  record(@Param('entity') entity: string, @Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.svc.record(entity, id, u);
  }
}

@Module({ providers: [AuditService], controllers: [AuditController] })
export class AuditModule {}

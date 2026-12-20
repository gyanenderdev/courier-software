import { BadRequestException, Controller, Delete, Get, Injectable, Module, NotFoundException, Param, Patch, Post, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { csvCell, csvObjects } from '../common/csv';
import { ci } from '../common/db';
import { PageQuery } from '../common/pagination';
import { ZodBody, ZodQuery } from '../common/zod';
import { PortalGuard } from '../portal/portal.module';
import { PrismaService } from '../prisma/prisma.service';
import { dependentsOf, MASTER_TYPES, MasterField, MasterType, masterType } from './master-types';

const ListQuery = PageQuery.extend({ q: z.string().trim().max(100).optional(), active: z.enum(['true', 'false']).optional() });
type ListQ = z.infer<typeof ListQuery>;

const RecordBody = z.object({
  code: z.string().trim().max(60).optional().nullable(),
  name: z.string().trim().min(1).max(300),
  active: z.boolean().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
type RecordInput = z.infer<typeof RecordBody>;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Turns one field's raw value into the stored value, or returns an error message. */
function cleanField(f: MasterField, raw: unknown): { value?: unknown; error?: string } {
  const empty = raw === undefined || raw === null || (typeof raw === 'string' && raw.trim() === '');
  if (empty) return f.required ? { error: `${f.label} is required` } : { value: undefined };
  switch (f.kind) {
    case 'number': {
      const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
      return Number.isFinite(n) ? { value: n } : { error: `${f.label} must be a number` };
    }
    case 'bool': {
      if (typeof raw === 'boolean') return { value: raw };
      const s = String(raw).trim().toLowerCase();
      if (['yes', 'y', 'true', '1'].includes(s)) return { value: true };
      if (['no', 'n', 'false', '0'].includes(s)) return { value: false };
      return { error: `${f.label} must be yes or no` };
    }
    case 'date': {
      const s = String(raw).trim();
      return DATE_RE.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) ? { value: s } : { error: `${f.label} must be a date (YYYY-MM-DD)` };
    }
    case 'select': {
      const s = String(raw).trim().toUpperCase();
      return f.options?.includes(s) ? { value: s } : { error: `${f.label} must be one of ${f.options?.join(', ')}` };
    }
    case 'email': {
      const s = String(raw).trim();
      return EMAIL_RE.test(s) ? { value: s } : { error: `${f.label} is not a valid email` };
    }
    default: {
      const s = String(raw).trim();
      return s.length > 2000 ? { error: `${f.label} is too long` } : { value: s };
    }
  }
}

@Injectable()
export class SimpleMastersService {
  constructor(private readonly prisma: PrismaService) {}

  def(type: string): MasterType {
    const d = masterType(type);
    if (!d) throw new NotFoundException(`Unknown master: ${type}`);
    return d;
  }

  async list(type: string, q: ListQ) {
    const d = this.def(type);
    const where: any = { type: d.type };
    if (q.active) where.active = q.active === 'true';
    if (q.q) where.OR = [{ name: { contains: q.q, ...ci() } }, { code: { contains: q.q, ...ci() } }];
    const [total, items] = await Promise.all([
      this.prisma.masterRecord.count({ where }),
      this.prisma.masterRecord.findMany({ where, orderBy: [{ code: 'asc' }, { name: 'asc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
    ]);
    return { total, page: q.page, pageSize: q.pageSize, items, refs: await this.refNames(d, items) };
  }

  /** Active records for dropdowns. */
  options(type: string) {
    const d = this.def(type);
    return this.prisma.masterRecord.findMany({
      where: { type: d.type, active: true }, orderBy: [{ code: 'asc' }, { name: 'asc' }], select: { id: true, code: true, name: true }, take: 5000,
    });
  }

  /** id -> "CODE · Name" for the ref fields and hubs shown in a list. */
  private async refNames(d: MasterType, items: { data: unknown }[]) {
    const ids = new Set<string>();
    const hubIds = new Set<string>();
    for (const it of items) {
      const data = (it.data ?? {}) as Record<string, unknown>;
      for (const f of d.fields) {
        const v = data[f.key];
        if (typeof v !== 'string' || !v) continue;
        if (f.kind === 'ref') ids.add(v);
        if (f.kind === 'hub') hubIds.add(v);
      }
    }
    const out: Record<string, string> = {};
    if (ids.size) for (const r of await this.prisma.masterRecord.findMany({ where: { id: { in: [...ids] } } })) out[r.id] = r.code ? `${r.code} · ${r.name}` : r.name;
    if (hubIds.size) for (const h of await this.prisma.hub.findMany({ where: { id: { in: [...hubIds] } } })) out[h.id] = `${h.code} · ${h.name}`;
    return out;
  }

  /** Checks and normalises a record; refs may be given as id or code (CSV import uses codes). */
  async clean(d: MasterType, b: RecordInput, existing?: { code: string | null; name: string; data: unknown; active: boolean }) {
    const errors: string[] = [];
    const codeMode = d.code ?? 'required';
    let code: string | null = b.code === undefined ? (existing?.code ?? null) : b.code?.trim() ? b.code.trim().toUpperCase() : null;
    if (codeMode === 'none') code = null;
    if (codeMode === 'required' && !code) errors.push(`${d.codeLabel ?? 'Code'} is required`);
    const prev = (existing?.data ?? {}) as Record<string, unknown>;
    const given = b.data ?? {};
    const data: Record<string, unknown> = {};
    for (const f of d.fields) {
      const raw = f.key in given ? given[f.key] : prev[f.key];
      const r = cleanField(f, raw);
      if (r.error) {
        errors.push(r.error);
        continue;
      }
      if (r.value === undefined) continue;
      if (f.kind === 'ref' || f.kind === 'hub') {
        const id = await this.resolveRef(f, String(r.value));
        if (!id) errors.push(`${f.label} "${r.value}" not found`);
        else data[f.key] = id;
      } else data[f.key] = r.value;
    }
    const unknownKeys = Object.keys(given).filter((k) => !d.fields.some((f) => f.key === k));
    if (unknownKeys.length) errors.push(`Unknown field(s): ${unknownKeys.join(', ')}`);
    if (errors.length) throw new BadRequestException({ message: errors.join('; '), errors: errors.map((message) => ({ path: '', message })) });
    return { code, name: b.name, active: b.active ?? existing?.active ?? true, data };
  }

  private async resolveRef(f: MasterField, v: string): Promise<string | null> {
    if (f.kind === 'hub') {
      const h = await this.prisma.hub.findFirst({ where: { OR: [{ id: v }, { code: v.toUpperCase() }] } });
      return h?.id ?? null;
    }
    const r = await this.prisma.masterRecord.findFirst({ where: { type: f.ref!, OR: [{ id: v }, { code: v.toUpperCase() }] } });
    return r?.id ?? null;
  }

  private async duplicateCheck(type: string, code: string | null, id?: string) {
    if (!code) return;
    const other = await this.prisma.masterRecord.findFirst({ where: { type, code, ...(id ? { NOT: { id } } : {}) } });
    if (other) throw new BadRequestException(`Code ${code} already exists`);
  }

  async create(type: string, b: RecordInput, u: AuthUser) {
    const d = this.def(type);
    const rec = await this.clean(d, b);
    await this.duplicateCheck(d.type, rec.code);
    const row = await this.prisma.masterRecord.create({ data: { type: d.type, ...rec, data: rec.data as any, createdById: u.id } });
    await audit(this.prisma, u.id, `master:${d.type}`, row.id, 'create', rec);
    return row;
  }

  async update(type: string, id: string, b: Partial<RecordInput>, u: AuthUser) {
    const d = this.def(type);
    const existing = await this.prisma.masterRecord.findFirst({ where: { id, type: d.type } });
    if (!existing) throw new NotFoundException('Record not found');
    const rec = await this.clean(d, { name: b.name ?? existing.name, code: b.code, active: b.active, data: b.data }, existing);
    await this.duplicateCheck(d.type, rec.code, id);
    const row = await this.prisma.masterRecord.update({ where: { id }, data: { ...rec, data: rec.data as any } });
    await audit(this.prisma, u.id, `master:${d.type}`, id, 'update', { before: { code: existing.code, name: existing.name, active: existing.active, data: existing.data }, after: rec });
    return row;
  }

  async remove(type: string, id: string, u: AuthUser) {
    const d = this.def(type);
    const existing = await this.prisma.masterRecord.findFirst({ where: { id, type: d.type } });
    if (!existing) throw new NotFoundException('Record not found');
    for (const dep of dependentsOf(d.type)) {
      const rows = await this.prisma.masterRecord.findMany({ where: { type: dep.type }, select: { name: true, data: true } });
      const user = rows.find((r) => (r.data as Record<string, unknown>)?.[dep.key] === id);
      if (user) throw new BadRequestException(`In use by ${masterType(dep.type)?.label} "${user.name}". Make it inactive instead.`);
    }
    await this.prisma.masterRecord.delete({ where: { id } });
    await audit(this.prisma, u.id, `master:${d.type}`, id, 'delete', { code: existing.code, name: existing.name, data: existing.data });
    return { ok: true };
  }

  header(d: MasterType) {
    return [...(d.code === 'none' ? [] : ['code']), 'name', ...d.fields.map((f) => f.key), 'active'];
  }

  async exportRows(type: string) {
    const d = this.def(type);
    const rows = await this.prisma.masterRecord.findMany({ where: { type: d.type }, orderBy: [{ code: 'asc' }, { name: 'asc' }] });
    const refs = await this.refCodes(d, rows);
    return {
      d,
      header: this.header(d),
      rows: rows.map((r) => {
        const data = (r.data ?? {}) as Record<string, unknown>;
        const vals = d.fields.map((f) => {
          const v = data[f.key];
          if (v === undefined || v === null) return '';
          if (f.kind === 'ref' || f.kind === 'hub') return refs[String(v)] ?? '';
          if (f.kind === 'bool') return v ? 'yes' : 'no';
          return v;
        });
        return [...(d.code === 'none' ? [] : [r.code ?? '']), r.name, ...vals, r.active ? 'yes' : 'no'];
      }),
    };
  }

  /** Export writes refs as codes so the file can be imported again. */
  private async refCodes(d: MasterType, rows: { data: unknown }[]) {
    const names = await this.refNames(d, rows);
    return Object.fromEntries(Object.entries(names).map(([id, label]) => [id, label.split(' · ')[0]]));
  }

  /** CSV import: rows with a code that exists are updated, others are added. */
  async import(type: string, csv: string, u: AuthUser) {
    const d = this.def(type);
    const rows = csvObjects(csv);
    if (rows.length > 20000) throw new BadRequestException('At most 20,000 rows per file');
    const errors: { row: number; error: string }[] = [];
    let created = 0;
    let updated = 0;
    for (const [i, r] of rows.entries()) {
      const data: Record<string, unknown> = {};
      for (const f of d.fields) {
        const v = r[f.key.toLowerCase()] ?? r[f.label.toLowerCase()];
        if (v !== undefined && v !== '') data[f.key] = v;
      }
      const activeRaw = (r.active ?? r.status ?? '').toLowerCase();
      const body = { code: r.code || null, name: r.name ?? '', data, active: activeRaw === '' ? undefined : ['yes', 'true', '1', 'active'].includes(activeRaw) };
      try {
        if (!body.name) throw new BadRequestException(`${d.nameLabel ?? 'Name'} is required`);
        const code = d.code === 'none' ? null : body.code?.trim().toUpperCase() || null;
        const existing = code ? await this.prisma.masterRecord.findFirst({ where: { type: d.type, code } }) : null;
        if (existing) {
          await this.update(d.type, existing.id, body, u);
          updated++;
        } else {
          await this.create(d.type, body, u);
          created++;
        }
      } catch (e: any) {
        errors.push({ row: i + 2, error: e?.response?.message ?? e?.message ?? 'Failed' });
      }
    }
    return { rows: rows.length, created, updated, errors: errors.slice(0, 200) };
  }

  /** Portal popups that are live today and meant for all customers. */
  async livePopups() {
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10);
    const rows = await this.prisma.masterRecord.findMany({ where: { type: 'popup', active: true }, orderBy: { createdAt: 'desc' } });
    return rows
      .map((r): Record<string, any> => ({ id: r.id, title: r.name, ...(r.data as Record<string, any>) }))
      .filter((p) => p.target === 'ALL' && p.from <= today && p.till >= today)
      .map(({ id, title, description, buttonText }) => ({ id, title, description, buttonText: buttonText ?? null }));
  }
}

@Controller('masters')
export class SimpleMastersController {
  constructor(private readonly svc: SimpleMastersService) {}

  @Get('types') @RequirePermission('masters:view')
  types() {
    return MASTER_TYPES;
  }

  @Get(':type') @RequirePermission('masters:view')
  list(@Param('type') type: string, @ZodQuery(ListQuery) q: ListQ) {
    return this.svc.list(type, q);
  }

  @Get(':type/options') @RequirePermission('masters:view')
  options(@Param('type') type: string) {
    return this.svc.options(type);
  }

  @Get(':type/export.csv') @RequirePermission('masters:export')
  async export(@Param('type') type: string, @Res() res: Response) {
    const { d, header, rows } = await this.svc.exportRows(type);
    const line = (cells: unknown[]) => cells.map(csvCell).join(',');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="master-${d.type}.csv"`);
    res.send('\uFEFF' + [line(header), ...rows.map(line)].join('\r\n'));
  }

  @Post(':type/import') @RequirePermission('masters:import')
  import(@Param('type') type: string, @ZodBody(z.object({ csv: z.string().min(1).max(10_000_000) })) b: { csv: string }, @CurrentUser() u: AuthUser) {
    return this.svc.import(type, b.csv, u);
  }

  @Post(':type') @RequirePermission('masters:create')
  create(@Param('type') type: string, @ZodBody(RecordBody) b: RecordInput, @CurrentUser() u: AuthUser) {
    return this.svc.create(type, b, u);
  }

  @Patch(':type/:id') @RequirePermission('masters:update')
  update(@Param('type') type: string, @Param('id') id: string, @ZodBody(RecordBody.partial()) b: Partial<RecordInput>, @CurrentUser() u: AuthUser) {
    return this.svc.update(type, id, b, u);
  }

  @Delete(':type/:id') @RequirePermission('masters:delete')
  remove(@Param('type') type: string, @Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.svc.remove(type, id, u);
  }
}

@Controller('portal/announcements')
@UseGuards(PortalGuard)
export class PortalAnnouncementsController {
  constructor(private readonly svc: SimpleMastersService) {}

  @Get() @RequirePermission('portal:use')
  list() {
    return this.svc.livePopups();
  }
}

@Module({ controllers: [SimpleMastersController, PortalAnnouncementsController], providers: [SimpleMastersService, PortalGuard], exports: [SimpleMastersService] })
export class SimpleMastersModule {}

import { istEnd, istToday } from '../common/dates';
import { BadRequestException, Body, Controller, Get, Injectable, Logger, Module, NotFoundException, Param, Post, Put } from '@nestjs/common';
import QRCode from 'qrcode';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { ZodBody, ZodQuery } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { buildIrnPayload, canCancelIrn, CANCEL_REASONS, EInvoiceDoc, notApplicable, payloadProblems, tooOldToReport } from './irn-payload';
import { IrpProvider, irpFromEnv } from './irp-provider';

export const EInvoiceSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  /** documents dated on or after this day need an IRN */
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  /** make the IRN as soon as an invoice / note is saved */
  autoGenerate: z.boolean().default(true),
  /** turnover 10 crore or more: IRP refuses documents older than 30 days */
  thirtyDayRule: z.boolean().default(false),
  pincode: z.string().trim().regex(/^[1-9][0-9]{5}$/, 'Pincode must be 6 digits').optional(),
  city: z.string().trim().max(50).optional(),
});
export type EInvoiceSettings = z.infer<typeof EInvoiceSettingsSchema>;

const Kind = z.enum(['invoice', 'note']);
type DocKind = z.infer<typeof Kind>;
const CancelSchema = z.object({ reason: z.enum(['1', '2', '3', '4']), remark: z.string().trim().min(3).max(100) });

const n = (v: unknown) => Number(v ?? 0);
const settingsOf = (c: { einvoiceSettings: unknown }): EInvoiceSettings => EInvoiceSettingsSchema.parse(c.einvoiceSettings ?? {});

@Injectable()
export class EInvoiceService {
  private readonly logger = new Logger('EInvoice');
  irp: IrpProvider = irpFromEnv();

  constructor(private readonly prisma: PrismaService) {}

  /** The document in IRP terms, plus its company settings and current e-invoice row. */
  private async load(kind: DocKind, id: string) {
    if (kind === 'invoice') {
      const inv = await this.prisma.invoice.findFirst({ where: { OR: [{ id }, { invoiceNo: id }] }, include: { company: true, customer: true, einvoice: true } });
      if (!inv) throw new NotFoundException('Invoice not found');
      const doc: EInvoiceDoc = {
        docType: 'INV', docNo: inv.invoiceNo, docDate: inv.invoiceDate,
        seller: this.seller(inv.company), buyer: this.buyer(inv.customer),
        grossAmount: n(inv.taxableAmount) + n(inv.discount), discount: n(inv.discount), taxableAmount: n(inv.taxableAmount), gstRate: n(inv.gstRate),
        cgst: n(inv.cgst), sgst: n(inv.sgst), igst: n(inv.igst), nonTaxable: n(inv.nonTaxableAmount), total: n(inv.total),
      };
      return { doc, company: inv.company, live: inv.status === 'FINAL', row: inv.einvoice, link: { invoiceId: inv.id }, entity: 'invoice', entityId: inv.id };
    }
    const note = await this.prisma.customerNote.findFirst({ where: { OR: [{ id }, { noteNo: id }] }, include: { company: true, customer: true, einvoice: true, invoice: true } });
    if (!note) throw new NotFoundException('Note not found');
    const doc: EInvoiceDoc = {
      docType: note.kind === 'CREDIT' ? 'CRN' : 'DBN', docNo: note.noteNo, docDate: note.noteDate,
      seller: this.seller(note.company), buyer: this.buyer(note.customer),
      grossAmount: n(note.taxableAmount), discount: 0, taxableAmount: n(note.taxableAmount), gstRate: n(note.gstRate),
      cgst: n(note.cgst), sgst: n(note.sgst), igst: n(note.igst), nonTaxable: 0, total: n(note.total),
      refInvoice: note.invoice ? { no: note.invoice.invoiceNo, date: note.invoice.invoiceDate } : null,
    };
    return { doc, company: note.company, live: note.status === 'ACTIVE', row: note.einvoice, link: { noteId: note.id }, entity: 'note', entityId: note.id };
  }

  private seller(c: { gstin: string | null; name: string; address: string | null; stateCode: string | null; einvoiceSettings: unknown }) {
    const s = settingsOf(c);
    return { gstin: c.gstin, name: c.name, address: c.address, city: s.city, pincode: s.pincode ?? c.address?.match(/\b[1-9]\d{5}\b/)?.[0], stateCode: c.stateCode || c.gstin?.slice(0, 2) };
  }

  private buyer(c: { gstin: string | null; name: string; address: string | null; city: string | null; pincode: string | null; country: string }) {
    return { gstin: c.gstin, name: c.name, address: c.address, city: c.city, pincode: c.pincode, country: c.country };
  }

  /** Does this document need an IRN? null = yes, otherwise why not. */
  private skipReason(company: { einvoiceSettings: unknown }, doc: EInvoiceDoc) {
    const s = settingsOf(company);
    if (!s.enabled) return 'E-invoicing is not switched on for this company';
    if (s.from && doc.docDate < new Date(`${s.from}T00:00:00+05:30`)) return `Dated before e-invoicing start (${s.from})`;
    return notApplicable(doc);
  }

  /** Make the IRN for an invoice or note. */
  async generate(kind: DocKind, id: string, user: AuthUser) {
    const d = await this.load(kind, id);
    if (!d.live) throw new BadRequestException('The document is cancelled');
    if (d.row?.status === 'GENERATED') throw new BadRequestException(`IRN already generated: ${d.row.irn}`);
    if (d.row?.status === 'CANCELLED') throw new BadRequestException('The IRN of this document was cancelled. The IRP does not accept the same number again: issue a new document.');
    const skip = this.skipReason(d.company, d.doc);
    if (skip) throw new BadRequestException(skip);
    if (settingsOf(d.company).thirtyDayRule && tooOldToReport(d.doc.docDate)) {
      throw new BadRequestException('The IRP does not accept documents older than 30 days for this company (turnover 10 crore or more)');
    }
    const payload = buildIrnPayload(d.doc);
    const problems = payloadProblems(d.doc);
    const save = (data: Record<string, unknown>) =>
      this.prisma.eInvoice.upsert({
        where: kind === 'invoice' ? { invoiceId: d.entityId } : { noteId: d.entityId },
        create: { docType: d.doc.docType, ...d.link, mode: this.irp.mode, payload: payload as any, createdById: user.id, ...data } as any,
        update: { mode: this.irp.mode, payload: payload as any, ...data },
      });
    if (problems.length) {
      await save({ status: 'FAILED', error: problems.join('. ') });
      throw new BadRequestException(problems.join('. '));
    }
    try {
      const r = await this.irp.generate(payload, d.doc.docDate);
      const dup = await this.prisma.eInvoice.findUnique({ where: { irn: r.irn } });
      if (dup && dup.id !== d.row?.id) throw new BadRequestException(`Duplicate IRN: this document number was already reported (${r.irn.slice(0, 12)}…)`);
      await save({ status: 'GENERATED', irn: r.irn, ackNo: r.ackNo, ackDate: r.ackDate, signedInvoice: r.signedInvoice, signedQrCode: r.signedQrCode, error: null });
      await audit(this.prisma, user.id, d.entity, d.entityId, 'irn_generate', { irn: r.irn, ackNo: r.ackNo, mode: this.irp.mode });
    } catch (e) {
      const msg = (e as Error).message;
      await save({ status: 'FAILED', error: msg });
      throw e instanceof BadRequestException ? e : new BadRequestException(`IRP: ${msg}`);
    }
    return this.status(kind, d.entityId);
  }

  /** Called after an invoice / note is saved. Never stops the save: a failure is kept on the row. */
  async autoGenerate(kind: DocKind, id: string, user: AuthUser) {
    try {
      const d = await this.load(kind, id);
      if (!settingsOf(d.company).autoGenerate || this.skipReason(d.company, d.doc)) return;
      await this.generate(kind, id, user);
    } catch (e) {
      this.logger.warn(`Auto IRN for ${kind} ${id} failed: ${(e as Error).message}`);
    }
  }

  /** Cancel an IRN on the IRP (only within 24 hours of generation). */
  async cancel(kind: DocKind, id: string, b: z.infer<typeof CancelSchema>, user: AuthUser) {
    const d = await this.load(kind, id);
    if (d.row?.status !== 'GENERATED' || !d.row.irn || !d.row.ackDate) throw new BadRequestException('No active IRN on this document');
    if (!canCancelIrn(d.row.ackDate)) throw new BadRequestException('IRN can be cancelled only within 24 hours. Issue a credit note instead.');
    const r = await this.irp.cancel(d.row.irn, b.reason, b.remark, d.doc.seller.gstin ?? '');
    await this.prisma.eInvoice.update({ where: { id: d.row.id }, data: { status: 'CANCELLED', cancelledAt: r.cancelledAt, cancelReason: CANCEL_REASONS[b.reason], cancelRemark: b.remark } });
    await audit(this.prisma, user.id, d.entity, d.entityId, 'irn_cancel', { irn: d.row.irn, reason: CANCEL_REASONS[b.reason], remark: b.remark });
    return this.status(kind, d.entityId);
  }

  /** E-invoice state of a document, with the problems the IRP would raise. */
  async status(kind: DocKind, id: string) {
    const d = await this.load(kind, id);
    const skip = this.skipReason(d.company, d.doc);
    const row = d.row ?? (await this.prisma.eInvoice.findUnique({ where: kind === 'invoice' ? { invoiceId: d.entityId } : { noteId: d.entityId } }));
    const { signedInvoice: _si, payload: _p, ...rest } = row ?? ({} as any);
    return {
      kind, id: d.entityId, docNo: d.doc.docNo, docType: d.doc.docType,
      state: row?.status ?? (skip ? 'NOT_APPLICABLE' : 'PENDING'),
      reason: row ? null : skip,
      problems: row?.status === 'GENERATED' || skip ? [] : payloadProblems(d.doc),
      cancellable: row?.status === 'GENERATED' && !!row.ackDate && canCancelIrn(row.ackDate),
      einvoice: row ? rest : null,
      mode: row?.mode ?? this.irp.mode,
    };
  }

  /** Register of invoices and notes in a period with their e-invoice state. */
  async register(q: { from?: Date; to?: Date; state?: string }) {
    const to = istEnd(q.to ?? istToday());
    const from = q.from ?? new Date(to.getTime() - 30 * 86_400_000);
    const [invs, notes] = await Promise.all([
      this.prisma.invoice.findMany({ where: { invoiceDate: { gte: from, lte: to }, status: 'FINAL' }, include: { company: true, customer: true, einvoice: true }, orderBy: { invoiceDate: 'desc' }, take: 1000 }),
      this.prisma.customerNote.findMany({ where: { noteDate: { gte: from, lte: to }, status: 'ACTIVE' }, include: { company: true, customer: true, einvoice: true }, orderBy: { noteDate: 'desc' }, take: 1000 }),
    ]);
    const rows = [
      ...invs.map((i) => ({ kind: 'invoice' as const, id: i.id, docNo: i.invoiceNo, docType: 'INV', date: i.invoiceDate, customer: i.customer, company: i.company, total: i.total, e: i.einvoice })),
      ...notes.map((x) => ({ kind: 'note' as const, id: x.id, docNo: x.noteNo, docType: x.kind === 'CREDIT' ? 'CRN' : 'DBN', date: x.noteDate, customer: x.customer, company: x.company, total: x.total, e: x.einvoice })),
    ].map((r) => {
      const skip = this.skipReason(r.company, { docType: 'INV', docNo: r.docNo, docDate: r.date, buyer: this.buyer(r.customer) } as EInvoiceDoc);
      return {
        kind: r.kind, id: r.id, docNo: r.docNo, docType: r.docType, date: r.date, total: r.total,
        customer: { code: r.customer.code, name: r.customer.name, gstin: r.customer.gstin },
        state: r.e?.status ?? (skip ? 'NOT_APPLICABLE' : 'PENDING'),
        reason: r.e ? r.e.error : skip,
        irn: r.e?.irn ?? null, ackNo: r.e?.ackNo ?? null, ackDate: r.e?.ackDate ?? null, mode: r.e?.mode ?? null,
      };
    });
    rows.sort((a, b) => b.date.getTime() - a.date.getTime());
    const filtered = q.state ? rows.filter((r) => r.state === q.state) : rows;
    const count = (s: string) => rows.filter((r) => r.state === s).length;
    return { from, to, mode: this.irp.mode, summary: { PENDING: count('PENDING'), FAILED: count('FAILED'), GENERATED: count('GENERATED'), CANCELLED: count('CANCELLED'), NOT_APPLICABLE: count('NOT_APPLICABLE') }, rows: filtered };
  }

  /** QR image (SVG) and IRN lines for the printed invoice, if it has an IRN. */
  async printBlock(kind: DocKind, id: string) {
    const row = await this.prisma.eInvoice.findUnique({ where: kind === 'invoice' ? { invoiceId: id } : { noteId: id } });
    if (!row || row.status !== 'GENERATED' || !row.signedQrCode) return null;
    const qrSvg = await QRCode.toString(row.signedQrCode, { type: 'svg', margin: 0, errorCorrectionLevel: 'L' });
    return { irn: row.irn!, ackNo: row.ackNo!, ackDate: row.ackDate!, qrSvg, sandbox: row.mode === 'SANDBOX' };
  }

  /** True when the document still has an IRN that is not cancelled (it then cannot be cancelled in books). */
  async hasActiveIrn(kind: DocKind, id: string) {
    const row = await this.prisma.eInvoice.findUnique({ where: kind === 'invoice' ? { invoiceId: id } : { noteId: id }, select: { status: true } });
    return row?.status === 'GENERATED';
  }
}

/** The document kind in the URL; anything else is a 400, not a server error. */
const kindOf = (kind: string): DocKind => {
  const r = Kind.safeParse(kind);
  if (!r.success) throw new BadRequestException('Kind must be "invoice" or "note"');
  return r.data;
};

@Controller('einvoice')
export class EInvoiceController {
  constructor(
    private readonly svc: EInvoiceService,
    private readonly prisma: PrismaService,
  ) {}

  @Get() @RequirePermission('invoice:view')
  register(@ZodQuery(z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional(), state: z.enum(['PENDING', 'FAILED', 'GENERATED', 'CANCELLED', 'NOT_APPLICABLE']).optional() })) q: any) {
    return this.svc.register(q);
  }

  // Settings routes come first: ':kind/:id' would otherwise catch GET /einvoice/settings/:companyId.
  @Get('settings/:companyId') @RequirePermission('companies:view')
  async settings(@Param('companyId') id: string) {
    const c = await this.prisma.company.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Company not found');
    return { companyId: c.id, mode: this.svc.irp.mode, ...settingsOf(c) };
  }

  @Put('settings/:companyId') @RequirePermission('companies:update')
  async saveSettings(@Param('companyId') id: string, @ZodBody(EInvoiceSettingsSchema) b: EInvoiceSettings, @CurrentUser() u: AuthUser) {
    const c = await this.prisma.company.findUnique({ where: { id } });
    if (!c) throw new NotFoundException('Company not found');
    if (b.enabled && !c.gstin) throw new BadRequestException('Add the company GSTIN before switching on e-invoicing');
    await this.prisma.company.update({ where: { id }, data: { einvoiceSettings: b as any } });
    await audit(this.prisma, u.id, 'company', id, 'einvoice_settings', b);
    return this.settings(id);
  }

  @Get(':kind/:id') @RequirePermission('invoice:view')
  status(@Param('kind') kind: string, @Param('id') id: string) {
    return this.svc.status(kindOf(kind), id);
  }

  @Post(':kind/:id/generate') @RequirePermission('invoice:einvoice')
  generate(@Param('kind') kind: string, @Param('id') id: string, @CurrentUser() u: AuthUser) {
    return this.svc.generate(kindOf(kind), id, u);
  }

  @Post(':kind/:id/cancel') @RequirePermission('invoice:einvoice')
  cancel(@Param('kind') kind: string, @Param('id') id: string, @ZodBody(CancelSchema) b: z.infer<typeof CancelSchema>, @CurrentUser() u: AuthUser) {
    return this.svc.cancel(kindOf(kind), id, b, u);
  }

  /** Generate IRNs for many pending documents; each result says OK or why not. */
  @Post('bulk-generate') @RequirePermission('invoice:einvoice')
  async bulk(@ZodBody(z.object({ docs: z.array(z.object({ kind: Kind, id: z.string() })).min(1).max(200) })) b: { docs: { kind: DocKind; id: string }[] }, @CurrentUser() u: AuthUser) {
    const results = [];
    for (const d of b.docs) {
      try {
        const r = await this.svc.generate(d.kind, d.id, u);
        results.push({ ...d, ok: true, docNo: r.docNo, irn: r.einvoice?.irn });
      } catch (e) {
        results.push({ ...d, ok: false, error: (e as Error).message });
      }
    }
    return { ok: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
  }

}

@Module({ providers: [EInvoiceService], controllers: [EInvoiceController], exports: [EInvoiceService] })
export class EInvoiceModule {}

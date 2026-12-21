import { Controller, Get, Module, NotFoundException, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { Public } from '../auth/decorators';
import { customerEntries } from '../accounts/accounts.module';
import { statement } from '../accounts/ledger';
import { csvCell } from '../common/csv';
import { readDocToken } from '../common/doc-link';
import { swOn } from '../notifications/switch-map';
import { PrismaService } from '../prisma/prisma.service';
import { ReportBuilderModule, ReportBuilderService } from '../reports/report-builder';
import { awbLabelHtml } from '../shipments/awb-label';
import { EInvoiceModule, EInvoiceService } from '../einvoice/einvoice.module';
import { invoiceHtml, InvoicesModule, InvoicesService } from '../invoices/invoices.module';
import { StorageModule, StorageService } from '../storage/storage.service';

const csv = (res: Response, name: string, lines: unknown[][]) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^A-Za-z0-9_-]+/g, '-')}.csv"`);
  res.send('\uFEFF' + lines.map((l) => l.map(csvCell).join(',')).join('\r\n'));
};

/**
 * Documents opened from links in alerts (no login: the signed token is the
 * permission, and it opens only the one document it names).
 */
@Controller('docs')
export class DocsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly reports: ReportBuilderService,
    private readonly invoices: InvoicesService,
    private readonly einvoice: EInvoiceService,
  ) {}

  @Public()
  @Get(':token')
  async open(@Param('token') token: string, @Res() res: Response) {
    const ref = readDocToken(token);
    if (!ref) throw new NotFoundException('This link is not valid or has expired');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    if (ref.k === 'awb' || ref.k === 'label' || ref.k === 'pod') {
      const s = await this.prisma.shipment.findUnique({ where: { id: ref.i }, include: { service: { select: { code: true, name: true } }, hub: { select: { code: true } }, customer: { select: { settings: true, billingCompany: { select: { name: true } } } } } });
      if (!s || s.status === 'CANCELLED') throw new NotFoundException('AWB not found');
      if (ref.k === 'awb') {
        // "Show amount in AWB PDF1" / "Show all amount" print the charges; "Hide all amount" wins.
        const st = s.customer.settings;
        const amounts = !swOn(st, 'hide_all_amount_in_pdf_1') && (swOn(st, 'show_all_amount_in_pdf_1') || swOn(st, 'show_amount_in_docket_pdf1_attachment'));
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:");
        return res.send(awbLabelHtml([s], s.customer.billingCompany?.name ?? '', { amounts }));
      }
      if (ref.k === 'label') {
        if (!s.labelData) throw new NotFoundException('No carrier label for this AWB');
        const fmt = s.labelFormat ?? 'PDF';
        res.setHeader('Content-Type', fmt === 'PNG' ? 'image/png' : fmt === 'ZPL' ? 'text/plain' : 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${s.awbNo}.${fmt.toLowerCase()}"`);
        return res.send(Buffer.from(s.labelData, 'base64'));
      }
      if (!s.podPath) throw new NotFoundException('No POD for this AWB');
      const f = await this.storage.read(s.podPath);
      res.setHeader('Content-Type', f.mime);
      res.setHeader('Content-Disposition', `inline; filename="POD-${s.awbNo}"`);
      return res.send(f.data);
    }
    if (ref.k === 'invoice') {
      const inv = await this.invoices.get(ref.i).catch(() => null);
      if (!inv || (inv as { status?: string }).status === 'CANCELLED') throw new NotFoundException('Invoice not found');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:");
      return res.send(invoiceHtml(inv, await this.einvoice.printBlock('invoice', inv.id)));
    }
    if (ref.k === 'ledger') {
      const c = await this.prisma.customer.findUnique({ where: { id: ref.i }, select: { code: true } });
      if (!c) throw new NotFoundException('Customer not found');
      const l = statement(await customerEntries(this.prisma, ref.i), ref.f ? new Date(ref.f) : undefined, ref.t ? new Date(ref.t) : undefined);
      return csv(res, `ledger-${c.code}`, [
        ['Date', 'Type', 'Ref', 'Narration', 'Debit', 'Credit', 'Balance'],
        ['', 'OPENING', '', '', '', '', l.opening],
        ...l.rows.map((r) => [r.date.toISOString().slice(0, 10), r.type, r.ref, r.narration ?? '', r.debit, r.credit, r.balance]),
        ['', 'CLOSING', '', '', l.totalDebit, l.totalCredit, l.closing],
      ]);
    }
    // MIS: a saved report, run for this customer only, without cost columns.
    const system = { id: 'system', permissions: [], hubIds: [], customerId: ref.i, role: 'Customer' } as any;
    const out = await this.reports.run(ref.r!, { from: ref.f!, to: ref.t!, dateField: 'booking', page: 1, pageSize: 50 } as any, system, { customerId: ref.i }, true, true);
    return csv(res, `${out.report.name}-${ref.f}-to-${ref.t}`, [out.columns.map((c) => c.label), ...out.rows]);
  }
}

@Module({ imports: [ReportBuilderModule, StorageModule, InvoicesModule, EInvoiceModule], controllers: [DocsController] })
export class DocsModule {}

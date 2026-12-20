import { BadRequestException, Controller, UseGuards, Delete, ForbiddenException, Get, Injectable, Module, NotFoundException, Param, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { audit } from '../common/audit';
import { ZodBody } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_UPLOAD_BYTES, StorageService } from '../storage/storage.service';
import { PortalGuard } from '../portal/portal.module';
import { TrackingModule, TrackingService } from '../tracking/tracking.module';
import { ShipmentsModule } from './shipments.module';
import { ShipmentsService } from './shipments.service';

export const ATTACHMENT_KINDS = ['INVOICE', 'PACKING_LIST', 'KYC', 'PHOTO', 'OTHER'] as const;

const AttachmentFields = z.object({
  kind: z.enum(ATTACHMENT_KINDS).default('OTHER'),
  name: z.string().trim().max(120).optional(),
  visibleToCustomer: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});
const CommentSchema = z.object({ text: z.string().trim().min(2).max(1000), internal: z.boolean().default(true) });
const PodFields = z.object({
  receiverName: z.string().trim().max(120).optional(),
  deliveredAt: z.coerce.date().optional(),
  markDelivered: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
});
const CloneSchema = z.object({
  reason: z.string().trim().min(3, 'Give a reason for cloning').max(200),
  copyBoxes: z.boolean().optional(),
  confirmOverLimit: z.boolean().optional(),
});

/**
 * The AWB edit page tabs from ITD: attachments, comments, POD upload from
 * the office and Clone with reason.
 */
@Injectable()
export class AwbDocsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly shipments: ShipmentsService,
    private readonly tracking: TrackingService,
  ) {}

  /** Shipment the user may see (hub and customer scope come from ShipmentsService.get). */
  private async shipment(id: string, user: AuthUser) {
    const s = await this.shipments.get(id, user);
    return s as { id: string; awbNo: string; status: string; bookingDate: Date; podPath: string | null; customerId: string };
  }

  private async names(ids: (string | null)[]) {
    const list = [...new Set(ids.filter((x): x is string => !!x))];
    if (!list.length) return new Map<string, string>();
    const users = await this.prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, name: true } });
    return new Map(users.map((u) => [u.id, u.name]));
  }

  async attachments(id: string, user: AuthUser) {
    const s = await this.shipment(id, user);
    const rows = await this.prisma.shipmentAttachment.findMany({
      where: { shipmentId: s.id, ...(user.customerId ? { visibleToCustomer: true } : {}) },
      orderBy: { createdAt: 'desc' },
    });
    const who = await this.names(rows.map((r) => r.uploadedById));
    return { rows: rows.map(({ path: _p, ...r }) => ({ ...r, uploadedBy: r.uploadedById ? who.get(r.uploadedById) ?? null : null })) };
  }

  async addAttachment(id: string, file: Express.Multer.File | undefined, b: z.infer<typeof AttachmentFields>, user: AuthUser) {
    const s = await this.shipment(id, user);
    if (!file) throw new BadRequestException('Attach a file (field name "file")');
    const count = await this.prisma.shipmentAttachment.count({ where: { shipmentId: s.id } });
    if (count >= 20) throw new BadRequestException('An AWB can have at most 20 attachments');
    const path = await this.storage.save('docs', file.buffer);
    const name = (b.name || file.originalname || b.kind).replace(/[^\w .()-]/g, '_').slice(0, 120);
    const a = await this.prisma.shipmentAttachment.create({
      data: { shipmentId: s.id, kind: b.kind, name, path, size: file.size, visibleToCustomer: b.visibleToCustomer, uploadedById: user.id },
    });
    await audit(this.prisma, user.id, 'shipment', s.id, 'attachment_add', { kind: a.kind, name: a.name });
    return this.attachments(s.id, user);
  }

  async file(id: string, attachmentId: string, user: AuthUser) {
    const s = await this.shipment(id, user);
    const a = await this.prisma.shipmentAttachment.findFirst({ where: { id: attachmentId, shipmentId: s.id } });
    if (!a || (user.customerId && !a.visibleToCustomer)) throw new NotFoundException('Attachment not found');
    return { ...(await this.storage.read(a.path)), name: a.name };
  }

  async removeAttachment(id: string, attachmentId: string, user: AuthUser) {
    const s = await this.shipment(id, user);
    const a = await this.prisma.shipmentAttachment.findFirst({ where: { id: attachmentId, shipmentId: s.id } });
    if (!a) throw new NotFoundException('Attachment not found');
    if (a.uploadedById !== user.id && !hasPermission(user.permissions, 'awb:delete')) {
      throw new ForbiddenException('Only the person who uploaded it, or someone with awb:delete, can remove it');
    }
    // the file stays on disk; the row goes, and the history keeps who removed what
    await this.prisma.shipmentAttachment.delete({ where: { id: a.id } });
    await audit(this.prisma, user.id, 'shipment', s.id, 'attachment_remove', { kind: a.kind, name: a.name });
    return this.attachments(s.id, user);
  }

  async comments(id: string, user: AuthUser) {
    const s = await this.shipment(id, user);
    const rows = await this.prisma.shipmentComment.findMany({
      where: { shipmentId: s.id, ...(user.customerId ? { internal: false } : {}) },
      orderBy: { createdAt: 'desc' },
    });
    const who = await this.names(rows.map((r) => r.userId));
    return { rows: rows.map((r) => ({ ...r, by: r.userId ? who.get(r.userId) ?? null : null })) };
  }

  async addComment(id: string, b: z.infer<typeof CommentSchema>, user: AuthUser) {
    const s = await this.shipment(id, user);
    await this.prisma.shipmentComment.create({ data: { shipmentId: s.id, text: b.text, internal: user.customerId ? false : b.internal, userId: user.id } });
    return this.comments(s.id, user);
  }

  /**
   * POD from the office (scanned copy from the carrier or the delivery boy).
   * Can also close the AWB as delivered, with the receiver's name and time.
   */
  async uploadPod(id: string, file: Express.Multer.File | undefined, b: z.infer<typeof PodFields>, user: AuthUser) {
    const s = await this.shipment(id, user);
    if (!file) throw new BadRequestException('Attach the POD file (field name "file")');
    if (s.status === 'CANCELLED') throw new BadRequestException('Shipment is cancelled');
    const delivered = s.status === 'DELIVERED';
    if (!delivered && !b.markDelivered) throw new BadRequestException('This AWB is not delivered yet. Tick "mark delivered" to close it with this POD.');
    const at = b.deliveredAt ?? new Date();
    if (at.getTime() > Date.now() + 5 * 60_000) throw new BadRequestException('Delivery time cannot be in the future');
    if (!delivered && at < new Date(s.bookingDate)) throw new BadRequestException('Delivery time cannot be before the booking date');
    const path = await this.storage.save('pod', file.buffer);
    if (!delivered) {
      await this.tracking.addEvent(s.id, {
        code: 'DELIVERED',
        description: b.receiverName ? `Delivered, received by ${b.receiverName}` : 'Delivered',
        eventAt: at,
        source: 'MANUAL',
        createdById: user.id,
      });
    }
    await this.prisma.shipment.update({
      where: { id: s.id },
      data: { podPath: path, ...(b.receiverName ? { receiverName: b.receiverName } : {}) },
    });
    await audit(this.prisma, user.id, 'shipment', s.id, 'pod_upload', { replaced: !!s.podPath, receiverName: b.receiverName, markedDelivered: !delivered });
    return this.shipments.get(s.id, user);
  }
}

@Controller('shipments')
export class AwbDocsController {
  constructor(
    private readonly svc: AwbDocsService,
    private readonly shipments: ShipmentsService,
  ) {}

  @Get(':id/attachments') @RequirePermission('awb:view')
  attachments(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.attachments(id, u); }

  @Post(':id/attachments') @RequirePermission('awb:update')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  add(@Param('id') id: string, @UploadedFile() file: Express.Multer.File | undefined, @ZodBody(AttachmentFields) b: z.infer<typeof AttachmentFields>, @CurrentUser() u: AuthUser) {
    return this.svc.addAttachment(id, file, b, u);
  }

  @Get(':id/attachments/:aid') @RequirePermission('awb:view')
  async download(@Param('id') id: string, @Param('aid') aid: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const f = await this.svc.file(id, aid, u);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename="${f.name.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.data);
  }

  @Delete(':id/attachments/:aid') @RequirePermission('awb:update')
  remove(@Param('id') id: string, @Param('aid') aid: string, @CurrentUser() u: AuthUser) { return this.svc.removeAttachment(id, aid, u); }

  @Get(':id/comments') @RequirePermission('awb:view')
  comments(@Param('id') id: string, @CurrentUser() u: AuthUser) { return this.svc.comments(id, u); }

  @Post(':id/comments') @RequirePermission('awb:view')
  comment(@Param('id') id: string, @ZodBody(CommentSchema) b: z.infer<typeof CommentSchema>, @CurrentUser() u: AuthUser) { return this.svc.addComment(id, b, u); }

  @Post(':id/pod') @RequirePermission('drs:pod_upload')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  pod(@Param('id') id: string, @UploadedFile() file: Express.Multer.File | undefined, @ZodBody(PodFields) b: z.infer<typeof PodFields>, @CurrentUser() u: AuthUser) {
    return this.svc.uploadPod(id, file, b, u);
  }

  @Post(':id/clone') @RequirePermission('awb:create')
  clone(@Param('id') id: string, @ZodBody(CloneSchema) b: z.infer<typeof CloneSchema>, @CurrentUser() u: AuthUser) {
    return this.shipments.clone(id, b, u);
  }
}

/** What the customer sees: shared attachments and non-internal comments; they can reply. */
@Controller('portal/shipments')
@UseGuards(PortalGuard)
export class PortalAwbDocsController {
  constructor(private readonly svc: AwbDocsService) {}

  @Get(':awb/attachments') @RequirePermission('portal:use')
  attachments(@Param('awb') awb: string, @CurrentUser() u: AuthUser) { return this.svc.attachments(awb, u); }

  @Get(':awb/attachments/:aid') @RequirePermission('portal:use')
  async download(@Param('awb') awb: string, @Param('aid') aid: string, @CurrentUser() u: AuthUser, @Res() res: Response) {
    const f = await this.svc.file(awb, aid, u);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename="${f.name.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.data);
  }

  @Get(':awb/comments') @RequirePermission('portal:use')
  comments(@Param('awb') awb: string, @CurrentUser() u: AuthUser) { return this.svc.comments(awb, u); }

  @Post(':awb/comments') @RequirePermission('portal:use')
  comment(@Param('awb') awb: string, @ZodBody(CommentSchema) b: z.infer<typeof CommentSchema>, @CurrentUser() u: AuthUser) { return this.svc.addComment(awb, b, u); }
}

@Module({ imports: [ShipmentsModule, TrackingModule], providers: [AwbDocsService, PortalGuard], controllers: [AwbDocsController, PortalAwbDocsController] })
export class AwbDocsModule {}

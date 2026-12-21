/**
 * Customer KYC from the portal. The customer fills in a KYC type, number and a
 * document; staff verify or reject it. With the customer switch "Show KYC page
 * in customer portal after login", the portal opens this page after login until
 * the KYC is submitted (and again if it is rejected).
 * Kept in Customer.settings.kyc.
 */
import { BadRequestException, Body, Controller, Get, NotFoundException, Param, Post, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { audit } from '../common/audit';
import { ZodBody } from '../common/zod';
import { swOn } from '../notifications/switch-map';
import { PrismaService } from '../prisma/prisma.service';
import { checkKyc } from '../shipments/validation';
import { MAX_UPLOAD_BYTES, StorageService } from '../storage/storage.service';
import { PortalGuard } from './portal.guard';

export const CUSTOMER_KYC_TYPES = ['GSTIN', 'PAN', 'AADHAAR', 'PASSPORT', 'VOTER_ID', 'OTHER'] as const;

export interface CustomerKyc {
  type: string;
  number: string;
  docPath?: string | null;
  status: 'SUBMITTED' | 'VERIFIED' | 'REJECTED';
  note?: string | null;
  submittedAt: string;
  reviewedAt?: string | null;
}

export const kycOf = (settings: unknown): CustomerKyc | null => ((settings as { kyc?: CustomerKyc } | null)?.kyc ?? null);

/** What the portal may see: no file path. */
export const kycView = (k: CustomerKyc | null) => (k ? { type: k.type, number: k.number, status: k.status, note: k.note ?? null, submittedAt: k.submittedAt, reviewedAt: k.reviewedAt ?? null, hasDoc: !!k.docPath } : null);

/** Portal must open the KYC page: switch on and nothing submitted (or it was rejected). */
export const kycRequired = (settings: unknown) => swOn(settings, 'show_kyc_after_login') && (!kycOf(settings) || kycOf(settings)!.status === 'REJECTED');

const SubmitSchema = z.object({ type: z.enum(CUSTOMER_KYC_TYPES), number: z.string().trim().min(2).max(30) });

@Controller('portal/kyc')
@UseGuards(PortalGuard)
export class PortalKycController {
  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService) {}

  private async customer(u: AuthUser) {
    const c = await this.prisma.customer.findUnique({ where: { id: u.customerId! }, select: { id: true, settings: true } });
    if (!c) throw new NotFoundException('Customer not found');
    return c;
  }

  @Get() @RequirePermission('portal:use')
  async get(@CurrentUser() u: AuthUser) {
    const c = await this.customer(u);
    return { kyc: kycView(kycOf(c.settings)), required: kycRequired(c.settings), types: CUSTOMER_KYC_TYPES };
  }

  /** Multipart: type, number and the document (JPG / PNG / PDF, up to 5 MB). */
  @Post() @RequirePermission('portal:use')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async submit(@Body() raw: unknown, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() u: AuthUser) {
    const b = SubmitSchema.safeParse(raw);
    if (!b.success) throw new BadRequestException(b.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '));
    const num = checkKyc(b.data.type, b.data.number);
    if (!num.ok) throw new BadRequestException(num.error);
    const c = await this.customer(u);
    const old = kycOf(c.settings);
    if (old?.status === 'VERIFIED') throw new BadRequestException('Your KYC is already verified. Please contact us to change it.');
    if (!file && !old?.docPath) throw new BadRequestException('Attach the KYC document (JPG, PNG or PDF)');
    const docPath = file ? await this.storage.save('kyc', file.buffer) : old!.docPath;
    const kyc: CustomerKyc = { type: b.data.type, number: num.value, docPath, status: 'SUBMITTED', note: null, submittedAt: new Date().toISOString(), reviewedAt: null };
    const fresh = await this.customer(u);
    await this.prisma.customer.update({ where: { id: c.id }, data: { settings: { ...((fresh.settings as object) ?? {}), kyc } as any } });
    await audit(this.prisma, u.id, 'customer', c.id, 'kyc_submit', { type: kyc.type, number: kyc.number });
    return { kyc: kycView(kyc), required: false };
  }
}

@Controller('customers')
export class CustomerKycController {
  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService) {}

  private async customer(id: string) {
    const c = await this.prisma.customer.findUnique({ where: { id }, select: { id: true, settings: true } });
    if (!c) throw new NotFoundException('Customer not found');
    return c;
  }

  @Get(':id/kyc') @RequirePermission('customers:view')
  async get(@Param('id') id: string) {
    const c = await this.customer(id);
    return { kyc: kycView(kycOf(c.settings)), required: kycRequired(c.settings) };
  }

  @Get(':id/kyc/doc') @RequirePermission('customers:view')
  async doc(@Param('id') id: string, @Res() res: Response) {
    const k = kycOf((await this.customer(id)).settings);
    if (!k?.docPath) throw new NotFoundException('No KYC document');
    const f = await this.storage.read(k.docPath);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', 'inline');
    res.send(f.data);
  }

  @Post(':id/kyc/review') @RequirePermission('customers:update')
  async review(@Param('id') id: string, @ZodBody(z.object({ status: z.enum(['VERIFIED', 'REJECTED']), note: z.string().trim().max(300).optional() })) b: { status: 'VERIFIED' | 'REJECTED'; note?: string }, @CurrentUser() u: AuthUser) {
    const c = await this.customer(id);
    const k = kycOf(c.settings);
    if (!k) throw new BadRequestException('The customer has not submitted KYC yet');
    if (b.status === 'REJECTED' && !b.note) throw new BadRequestException('Write why the KYC is rejected');
    const kyc: CustomerKyc = { ...k, status: b.status, note: b.note ?? null, reviewedAt: new Date().toISOString() };
    await this.prisma.customer.update({ where: { id }, data: { settings: { ...((c.settings as object) ?? {}), kyc } as any } });
    await audit(this.prisma, u.id, 'customer', id, `kyc_${b.status.toLowerCase()}`, { note: b.note });
    return { kyc: kycView(kyc), required: kycRequired({ ...((c.settings as object) ?? {}), kyc }) };
  }
}

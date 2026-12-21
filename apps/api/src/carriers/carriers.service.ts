import { BadRequestException, Controller, Get, HttpCode, Injectable, Module, NotFoundException, Param, Post, Put } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { auditChange } from '../common/audit';
import { ZodBody } from '../common/zod';
import { serviceSettings } from '../masters/party-settings';
import { PrismaService } from '../prisma/prisma.service';
import { credentialStatus, docKind, MappingService, resolveApiCode, resolveProfile } from './api-mapping';
import { loadCredentials, maskSecrets } from './credentials';
import { RecordingHttp } from './http';
import { ADAPTERS, getAdapter } from './registry';
import { BookingResult, CarrierAdapter, CarrierContext, CarrierError, CarrierShipment, TrackingResult } from './types';

type ServiceRef = MappingService;

@Injectable()
export class CarriersService {
  constructor(private readonly prisma: PrismaService) {}

  adapterFor(service: ServiceRef): CarrierAdapter {
    const adapter = getAdapter(service.vendor.carrierCode);
    if (!adapter) throw new BadRequestException(`No carrier adapter "${service.vendor.carrierCode}"`);
    return adapter;
  }

  private context(adapter: CarrierAdapter, service: ServiceRef): { ctx: CarrierContext; http: RecordingHttp } {
    const { profile } = resolveProfile(service, adapter.code);
    const http = new RecordingHttp(adapter.code);
    const credentials = loadCredentials(profile, adapter.requiredCredentials, adapter.code);
    return { ctx: { credentials, http }, http };
  }

  private async log(
    adapter: CarrierAdapter,
    operation: string,
    shipmentId: string | null,
    http: RecordingHttp | null,
    started: number,
    error?: unknown,
  ) {
    const calls = http?.calls ?? [];
    await this.prisma.carrierLog.create({
      data: {
        shipmentId,
        carrier: adapter.code,
        operation,
        success: !error,
        durationMs: Date.now() - started,
        request: maskSecrets(calls.map((c) => ({ method: c.method, url: c.url, body: c.request }))) as any,
        response: maskSecrets(calls.map((c) => ({ status: c.status, body: c.response, error: c.error }))) as any,
        error: error ? String((error as Error).message ?? error).slice(0, 1000) : null,
      },
    });
  }

  async book(shipmentId: string, service: ServiceRef, shipment: CarrierShipment): Promise<BookingResult> {
    const adapter = this.adapterFor(service);
    if (!adapter.capabilities.booking) throw new BadRequestException(`${adapter.name} has no booking API`);
    const started = Date.now();
    let http: RecordingHttp | null = null;
    try {
      const c = this.context(adapter, service);
      http = c.http;
      const result = await adapter.createShipment(c.ctx, shipment);
      await this.log(adapter, 'BOOK', shipmentId, http, started);
      return result;
    } catch (e) {
      await this.log(adapter, 'BOOK', shipmentId, http, started, e);
      if (e instanceof CarrierError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  async track(service: ServiceRef, forwardingNos: string[]): Promise<TrackingResult[]> {
    const adapter = this.adapterFor(service);
    if (!adapter.capabilities.tracking) return [];
    const started = Date.now();
    let http: RecordingHttp | null = null;
    try {
      const c = this.context(adapter, service);
      http = c.http;
      const result = await adapter.track(c.ctx, forwardingNos);
      await this.log(adapter, 'TRACK', null, http, started);
      return result;
    } catch (e) {
      await this.log(adapter, 'TRACK', null, http, started, e);
      throw e;
    }
  }

  /** The API code and credentials profile a booking of this shipment would use. */
  apiCodeFor(service: ServiceRef, docType: string, actualWeight: number) {
    return resolveApiCode(service, docKind(docType, actualWeight)).code;
  }

  private row(s: ServiceRef & { id: string; name: string; active: boolean; autoBook: boolean; vendor: { id: string; code: string; name: string; carrierCode: string; settings: unknown } }) {
    const adapter = getAdapter(s.vendor.carrierCode);
    const own = serviceSettings(s.settings);
    const ven = (s.vendor.settings && typeof s.vendor.settings === 'object' ? s.vendor.settings : {}) as Record<string, unknown>;
    const profile = resolveProfile(s, adapter?.code ?? s.vendor.carrierCode);
    const credentials = adapter ? credentialStatus(adapter, profile.profile) : { profile: profile.profile, ready: false, present: [], missing: [] };
    return {
      serviceId: s.id, serviceCode: s.code, serviceName: s.name, active: s.active, autoBook: s.autoBook,
      vendor: { id: s.vendor.id, code: s.vendor.code, name: s.vendor.name },
      adapter: adapter ? { code: adapter.code, name: adapter.name, capabilities: adapter.capabilities, canTest: !!adapter.testConnection } : { code: s.vendor.carrierCode, name: 'Unknown adapter', capabilities: null, canTest: false },
      // What a user typed (editable here)
      carrierServiceCode: s.carrierServiceCode, credentialProfile: s.credentialProfile,
      apiDoxCode: own.apiDoxCode ?? null, apiNonDoxCode: own.apiNonDoxCode ?? null, apiEnvelopeCode: own.apiEnvelopeCode ?? null,
      vendorCodes: { dox: (ven.apiDoxCode as string) || null, nonDox: (ven.apiNonDoxCode as string) || null, envelope: (ven.apiEnvelopeCode as string) || null },
      // What a booking will really send
      effective: {
        DOX: resolveApiCode(s, 'DOX'), NDOX: resolveApiCode(s, 'NDOX'), ENVELOPE: resolveApiCode(s, 'ENVELOPE'),
        profile,
      },
      credentials,
    };
  }

  async mapping() {
    const list = await this.prisma.service.findMany({ orderBy: { code: 'asc' }, include: { vendor: true } });
    return list.map((s) => this.row(s));
  }

  async mappingOne(id: string) {
    const s = await this.prisma.service.findUnique({ where: { id }, include: { vendor: true } });
    if (!s) throw new NotFoundException('Service not found');
    return this.row(s);
  }

  async updateMapping(id: string, b: MappingUpdate, user: AuthUser) {
    const s = await this.prisma.service.findUnique({ where: { id } });
    if (!s) throw new NotFoundException('Service not found');
    const settings = serviceSettings(s.settings);
    for (const k of ['apiDoxCode', 'apiNonDoxCode', 'apiEnvelopeCode'] as const) if (k in b) settings[k] = b[k] ?? null;
    const data: Record<string, unknown> = { settings: settings as any };
    if ('carrierServiceCode' in b) data.carrierServiceCode = b.carrierServiceCode ?? null;
    if ('credentialProfile' in b) data.credentialProfile = b.credentialProfile ? b.credentialProfile.toUpperCase() : null;
    if (b.autoBook !== undefined) data.autoBook = b.autoBook;
    await this.prisma.service.update({ where: { id }, data });
    const old = serviceSettings(s.settings);
    const before = { carrierServiceCode: s.carrierServiceCode, credentialProfile: s.credentialProfile, autoBook: s.autoBook, apiDoxCode: old.apiDoxCode, apiNonDoxCode: old.apiNonDoxCode, apiEnvelopeCode: old.apiEnvelopeCode };
    const after = { ...before, ...Object.fromEntries(Object.entries(data).filter(([k]) => k !== 'settings')), apiDoxCode: settings.apiDoxCode, apiNonDoxCode: settings.apiNonDoxCode, apiEnvelopeCode: settings.apiEnvelopeCode };
    await auditChange(this.prisma, user.id, 'service', id, before, after, 'api-mapping');
    return this.mappingOne(id);
  }

  /** Calls the carrier's login (or similar) with this service's credentials. Never books anything. */
  async test(id: string) {
    const s = await this.prisma.service.findUnique({ where: { id }, include: { vendor: true } });
    if (!s) throw new NotFoundException('Service not found');
    const adapter = getAdapter(s.vendor.carrierCode);
    if (!adapter) return { ok: false, message: `No carrier adapter "${s.vendor.carrierCode}"` };
    if (adapter.code === 'manual') return { ok: false, message: 'This vendor has no API (manual). Nothing to test.' };
    const status = credentialStatus(adapter, resolveProfile(s, adapter.code).profile);
    if (!status.ready) return { ok: false, message: `Credentials missing: ${status.missing.join(', ')}` };
    if (!adapter.testConnection) return { ok: true, message: 'Credentials are set. This adapter has no test call yet.' };
    const started = Date.now();
    let http: RecordingHttp | null = null;
    try {
      const c = this.context(adapter, s);
      http = c.http;
      const message = await adapter.testConnection(c.ctx);
      await this.log(adapter, 'TEST', null, http, started);
      return { ok: true, message, durationMs: Date.now() - started };
    } catch (e) {
      await this.log(adapter, 'TEST', null, http, started, e);
      return { ok: false, message: String((e as Error).message ?? e).slice(0, 300), durationMs: Date.now() - started };
    }
  }
}

const blankToNull = (max: number, re?: RegExp) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), (re ? z.string().trim().regex(re, 'Use letters, digits and _ only') : z.string().trim()).max(max).nullable()).optional();
const MappingUpdateSchema = z.object({
  carrierServiceCode: blankToNull(40),
  credentialProfile: blankToNull(40, /^[A-Za-z0-9_]+$/),
  apiDoxCode: blankToNull(20),
  apiNonDoxCode: blankToNull(20),
  apiEnvelopeCode: blankToNull(20),
  autoBook: z.boolean().optional(),
});
type MappingUpdate = z.infer<typeof MappingUpdateSchema>;

@Controller('carriers')
export class CarriersController {
  constructor(private readonly svc: CarriersService) {}

  @Get('mapping')
  @RequirePermission('services:view')
  mapping() {
    return this.svc.mapping();
  }

  @Put('mapping/:id')
  @RequirePermission('services:update')
  update(@Param('id') id: string, @ZodBody(MappingUpdateSchema) b: MappingUpdate, @CurrentUser() u: AuthUser) {
    return this.svc.updateMapping(id, b, u);
  }

  @Post('mapping/:id/test')
  @HttpCode(200)
  @RequirePermission('services:update')
  test(@Param('id') id: string) {
    return this.svc.test(id);
  }

  @Get()
  @RequirePermission('vendors:view')
  list() {
    return ADAPTERS.map((a) => ({
      code: a.code,
      name: a.name,
      capabilities: a.capabilities,
      requiredCredentials: a.requiredCredentials,
    }));
  }
}

@Module({ providers: [CarriersService], controllers: [CarriersController], exports: [CarriersService] })
export class CarriersModule {}

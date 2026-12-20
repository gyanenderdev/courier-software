import { BadRequestException, Controller, Get, Injectable, Module } from '@nestjs/common';
import { RequirePermission } from '../auth/decorators';
import { PrismaService } from '../prisma/prisma.service';
import { loadCredentials, maskSecrets } from './credentials';
import { RecordingHttp } from './http';
import { ADAPTERS, getAdapter } from './registry';
import { BookingResult, CarrierAdapter, CarrierContext, CarrierError, CarrierShipment, TrackingResult } from './types';

interface ServiceRef {
  code: string;
  credentialProfile: string | null;
  vendor: { carrierCode: string };
}

@Injectable()
export class CarriersService {
  constructor(private readonly prisma: PrismaService) {}

  adapterFor(service: ServiceRef): CarrierAdapter {
    const adapter = getAdapter(service.vendor.carrierCode);
    if (!adapter) throw new BadRequestException(`No carrier adapter "${service.vendor.carrierCode}"`);
    return adapter;
  }

  private context(adapter: CarrierAdapter, service: ServiceRef): { ctx: CarrierContext; http: RecordingHttp } {
    const profile = service.credentialProfile ?? adapter.code;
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
}

@Controller('carriers')
export class CarriersController {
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

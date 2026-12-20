import { Controller, Get, Injectable, Logger, Module, NotFoundException, OnApplicationBootstrap, OnModuleDestroy, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, Public, RequirePermission } from '../auth/decorators';
import { CarriersModule, CarriersService } from '../carriers/carriers.service';
import { CarrierEvent } from '../carriers/types';
import { ZodBody } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { advanceStatus, eventToStatus, FINAL_STATUSES } from '../shipments/status';

const ManualEventSchema = z.object({
  code: z.enum(['PICKED_UP', 'IN_TRANSIT', 'CUSTOMS', 'ARRIVED', 'OUT_FOR_DELIVERY', 'DELIVERED', 'ON_HOLD', 'RTO', 'OTHER']),
  description: z.string().trim().min(2).max(300),
  location: z.string().trim().max(100).optional(),
  eventAt: z.coerce.date().optional(),
});

@Injectable()
export class TrackingService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TrackingService.name);
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly carriers: CarriersService,
  ) {}

  onApplicationBootstrap() {
    const minutes = Number(process.env.TRACKING_POLL_MINUTES ?? 0);
    if (minutes > 0) {
      this.timer = setInterval(() => void this.syncAll().catch((e) => this.logger.error(e)), minutes * 60_000);
      this.logger.log(`Carrier tracking sync every ${minutes} min`);
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async addEvent(shipmentId: string, e: { code: string; description: string; location?: string; eventAt: Date; source: 'MANUAL' | 'CARRIER' | 'SYSTEM'; externalKey?: string; createdById?: string }) {
    return this.prisma.$transaction(async (tx) => {
      const s = await tx.shipment.findUnique({ where: { id: shipmentId } });
      if (!s) throw new NotFoundException('Shipment not found');
      if (e.externalKey) {
        const exists = await tx.trackingEvent.findUnique({ where: { shipmentId_externalKey: { shipmentId, externalKey: e.externalKey } } });
        if (exists) return null;
      }
      const event = await tx.trackingEvent.create({ data: { shipmentId, ...e } });
      const next = advanceStatus(s.status, eventToStatus(e.code));
      if (next) {
        await tx.shipment.update({
          where: { id: shipmentId },
          data: { status: next, deliveredAt: next === 'DELIVERED' ? e.eventAt : undefined },
        });
      }
      return event;
    });
  }

  /** Pull tracking from carrier APIs for every open shipment that has a forwarding number. */
  async syncAll(): Promise<{ checked: number; newEvents: number; errors: number }> {
    if (this.running) return { checked: 0, newEvents: 0, errors: 0 };
    this.running = true;
    let checked = 0;
    let newEvents = 0;
    let errors = 0;
    try {
      const open = await this.prisma.shipment.findMany({
        where: { forwardingNo: { not: null }, status: { notIn: FINAL_STATUSES } },
        select: { id: true, forwardingNo: true, serviceId: true },
        take: 5000,
      });
      const byService = new Map<string, typeof open>();
      for (const s of open) byService.set(s.serviceId, [...(byService.get(s.serviceId) ?? []), s]);
      for (const [serviceId, list] of byService) {
        const service = await this.prisma.service.findUniqueOrThrow({ where: { id: serviceId }, include: { vendor: true } });
        for (let i = 0; i < list.length; i += 25) {
          const batch = list.slice(i, i + 25);
          try {
            const results = await this.carriers.track(service, batch.map((b) => b.forwardingNo!));
            checked += batch.length;
            for (const r of results) {
              const ship = batch.find((b) => b.forwardingNo === r.forwardingNo);
              if (!ship) continue;
              newEvents += await this.saveCarrierEvents(ship.id, r.events);
            }
          } catch (e) {
            errors++;
            this.logger.warn(`Tracking sync failed for ${service.code}: ${(e as Error).message}`);
          }
        }
      }
    } finally {
      this.running = false;
    }
    return { checked, newEvents, errors };
  }

  async saveCarrierEvents(shipmentId: string, events: CarrierEvent[]) {
    let added = 0;
    for (const e of [...events].sort((a, b) => a.eventAt.getTime() - b.eventAt.getTime())) {
      const r = await this.addEvent(shipmentId, { ...e, source: 'CARRIER' });
      if (r) added++;
    }
    return added;
  }
}

@Controller('tracking')
export class TrackingController {
  constructor(
    private readonly tracking: TrackingService,
    private readonly prisma: PrismaService,
  ) {}

  @Post('shipments/:id/events')
  @RequirePermission('tracking:create')
  add(@Param('id') id: string, @ZodBody(ManualEventSchema) b: z.infer<typeof ManualEventSchema>, @CurrentUser() u: AuthUser) {
    return this.tracking.addEvent(id, { ...b, eventAt: b.eventAt ?? new Date(), source: 'MANUAL', createdById: u.id });
  }

  @Post('sync')
  @RequirePermission('tracking:update')
  sync() {
    return this.tracking.syncAll();
  }

  /** Public tracking page data: no prices, no vendor, no addresses. */
  @Public()
  @Get('public/:awbNo')
  async publicTrack(@Param('awbNo') awbNo: string) {
    const s = await this.prisma.shipment.findUnique({
      where: { awbNo: awbNo.toUpperCase() },
      select: {
        awbNo: true,
        bookingDate: true,
        status: true,
        originCountry: true,
        destCountry: true,
        destCity: true,
        pieces: true,
        deliveredAt: true,
        events: { orderBy: { eventAt: 'desc' }, select: { code: true, description: true, location: true, eventAt: true } },
      },
    });
    if (!s || s.status === 'CANCELLED') throw new NotFoundException('AWB not found');
    return s;
  }
}

@Module({ imports: [CarriersModule], providers: [TrackingService], controllers: [TrackingController], exports: [TrackingService] })
export class TrackingModule {}

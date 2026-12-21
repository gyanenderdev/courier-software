import { Controller, Get, Injectable, Logger, Module, NotFoundException, OnApplicationBootstrap, OnModuleDestroy, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { AuthUser, CurrentUser, Public, RequirePermission } from '../auth/decorators';
import { CarriersModule, CarriersService } from '../carriers/carriers.service';
import { CarrierEvent } from '../carriers/types';
import { ZodBody } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { advanceStatus, eventToStatus, FINAL_STATUSES } from '../shipments/status';
import { docUrl } from '../common/doc-link';
import { serviceSettings, switchOn } from '../masters/party-settings';
import { swOn } from '../notifications/switch-map';

/**
 * Tracking website switches (service, then vendor):
 *  - hide forwarding no.; show forwarding no. 2 instead of 1; no link on the forwarding no.
 *  - POD on the website: customer switch "Show POD on website", unless the service / vendor hides it
 * The link is the service (else vendor) tracking URL; "{no}" in it is replaced, else the no. is added at the end.
 */
export function websiteTracking(s: { forwardingNo: string | null; forwardingNo2: string | null; hasPod: boolean }, customer: unknown, service: unknown, vendor: unknown) {
  const sv = serviceSettings(service);
  const vOn = (k: string) => switchOn(vendor, k);
  const hide = sv.hideForwardingNoOnWebsite || switchOn(sv, 'hide_forwarding_no_from_website');
  const second = sv.sendForwardingNo2 || switchOn(sv, 'send_forwarding_no_2_in_website') || vOn('send_forwarding_no_2_in_website');
  const no = hide ? null : (second ? s.forwardingNo2 : s.forwardingNo) || null;
  const noLink = switchOn(sv, 'dont_show_link_on_click') || vOn('dont_show_click_link');
  const url = sv.trackingUrl || ((vendor as { trackingUrl?: string } | null)?.trackingUrl ?? null);
  const forwardingLink = no && url && !noLink ? (url.includes('{no}') ? url.replace('{no}', encodeURIComponent(no)) : url + encodeURIComponent(no)) : null;
  const showPod = s.hasPod && swOn(customer, 'show_pod_on_website') && !switchOn(sv, 'hide_pod_image_from_website') && !vOn('hide_pod_image_from_website');
  return { forwardingNo: no, forwardingLink, showPod };
}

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

  /** Public tracking page data: no prices, no vendor, no addresses; forwarding no. and POD as the switches allow. */
  @Public()
  @Get('public/:awbNo')
  async publicTrack(@Param('awbNo') awbNo: string) {
    const s = await this.prisma.shipment.findUnique({
      where: { awbNo: awbNo.toUpperCase() },
      select: {
        id: true,
        awbNo: true,
        bookingDate: true,
        status: true,
        originCountry: true,
        destCountry: true,
        destCity: true,
        pieces: true,
        deliveredAt: true,
        forwardingNo: true,
        forwardingNo2: true,
        podPath: true,
        customer: { select: { settings: true } },
        service: { select: { settings: true, vendor: { select: { settings: true } } } },
        events: { orderBy: { eventAt: 'desc' }, select: { code: true, description: true, location: true, eventAt: true } },
      },
    });
    if (!s || s.status === 'CANCELLED') throw new NotFoundException('AWB not found');
    const { id, forwardingNo, forwardingNo2, podPath, customer, service, ...rest } = s;
    const w = websiteTracking({ forwardingNo, forwardingNo2, hasPod: !!podPath }, customer.settings, service.settings, service.vendor.settings);
    return { ...rest, forwardingNo: w.forwardingNo, forwardingLink: w.forwardingLink, podUrl: w.showPod ? docUrl({ k: 'pod', i: id }) : null };
  }
}

@Module({ imports: [CarriersModule], providers: [TrackingService], controllers: [TrackingController], exports: [TrackingService] })
export class TrackingModule {}

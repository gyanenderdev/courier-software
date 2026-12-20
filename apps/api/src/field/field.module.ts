import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { AuthUser, CurrentUser } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';
import { PrismaService } from '../prisma/prisma.service';

/** Open work older than this is still shown; closed work only for today. */
const LOOKBACK_DAYS = 7;

/**
 * One call for the field app: the pickups and deliveries assigned to the
 * logged-in person. Always "mine", whatever else the role may see.
 */
@Injectable()
export class FieldService {
  constructor(private readonly prisma: PrismaService) {}

  async work(user: AuthUser) {
    const since = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000);
    const canPickup = hasPermission(user.permissions, 'pickup:view');
    const canDeliver = hasPermission(user.permissions, 'drs:view');
    const [sheets, runs] = await Promise.all([
      canPickup
        ? this.prisma.pickupSheet.findMany({
            where: { assignedToId: user.id, closed: false, date: { gte: since } },
            orderBy: { date: 'asc' },
            include: {
              hub: { select: { code: true, name: true } },
              pickups: {
                orderBy: [{ priority: 'desc' }, { pickupNo: 'asc' }],
                select: {
                  id: true, pickupNo: true, status: true, statusReason: true, contactName: true, phone: true, address: true, pickupDate: true, timeSlot: true,
                  pieces: true, weight: true, remarks: true, priority: true, pickedAt: true, customer: { select: { code: true, name: true } },
                },
              },
            },
          })
        : [],
      canDeliver
        ? this.prisma.drs.findMany({
            where: { deliveryBoyId: user.id, status: 'OUT', date: { gte: since } },
            orderBy: { date: 'asc' },
            include: {
              hub: { select: { code: true, name: true } },
              items: {
                orderBy: { shipment: { awbNo: 'asc' } },
                select: {
                  id: true, result: true, receiverName: true, relation: true, reason: true, podPath: true, resultAt: true,
                  shipment: { select: { awbNo: true, consignee: true, pieces: true, actualWeight: true, paymentMode: true, taxableAmount: true, contents: true } },
                },
              },
            },
          })
        : [],
    ]);
    const pickups = sheets.flatMap((s) => s.pickups);
    const items = runs.flatMap((r) => r.items);
    return {
      user: { name: user.name, role: user.role },
      canPickup,
      canDeliver,
      canUploadPod: hasPermission(user.permissions, 'drs:pod_upload'),
      summary: {
        pickupsOpen: pickups.filter((p) => p.status === 'ASSIGNED').length,
        pickupsDone: pickups.filter((p) => p.status === 'PICKED').length,
        pickupsFailed: pickups.filter((p) => p.status === 'FAILED').length,
        deliveriesOpen: items.filter((i) => i.result === 'PENDING').length,
        delivered: items.filter((i) => i.result === 'DELIVERED').length,
        undelivered: items.filter((i) => i.result === 'UNDELIVERED').length,
        podMissing: items.filter((i) => i.result === 'DELIVERED' && !i.podPath).length,
      },
      sheets: sheets.map((s) => ({ id: s.id, sheetNo: s.sheetNo, date: s.date, hub: s.hub, pickups: s.pickups })),
      runs: runs.map((r) => ({ id: r.id, drsNo: r.drsNo, date: r.date, vehicleNo: r.vehicleNo, hub: r.hub, items: r.items.map((i) => ({ ...i, hasPod: !!i.podPath, podPath: undefined })) })),
    };
  }
}

@Controller('field')
export class FieldController {
  constructor(private readonly svc: FieldService) {}

  @Get('work')
  work(@CurrentUser() u: AuthUser) {
    return this.svc.work(u);
  }
}

@Module({ providers: [FieldService], controllers: [FieldController] })
export class FieldModule {}

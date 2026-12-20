import { ShipmentStatus } from '../generated/prisma/enums';
import { EventCode } from '../carriers/types';

/** Forward-only ordering so a late carrier event can't move a shipment backwards. */
const RANK: Record<ShipmentStatus, number> = {
  BOOKED: 0,
  PICKED_UP: 1,
  IN_SCANNED: 2,
  BAGGED: 3,
  MANIFESTED: 4,
  IN_TRANSIT: 5,
  ON_HOLD: 5,
  OUT_FOR_DELIVERY: 6,
  DELIVERED: 7,
  RTO: 7,
  CANCELLED: 8,
};

export const FINAL_STATUSES: ShipmentStatus[] = ['DELIVERED', 'RTO', 'CANCELLED'];

export function eventToStatus(code: EventCode | string): ShipmentStatus | null {
  switch (code) {
    case 'PICKED_UP':
      return 'PICKED_UP';
    case 'IN_TRANSIT':
    case 'CUSTOMS':
    case 'ARRIVED':
      return 'IN_TRANSIT';
    case 'OUT_FOR_DELIVERY':
      return 'OUT_FOR_DELIVERY';
    case 'DELIVERED':
      return 'DELIVERED';
    case 'RTO':
      return 'RTO';
    case 'ON_HOLD':
      return 'ON_HOLD';
    default:
      return null;
  }
}

/** Returns the status to store, or null if `next` would be a step backwards. */
export function advanceStatus(current: ShipmentStatus, next: ShipmentStatus | null): ShipmentStatus | null {
  if (!next || FINAL_STATUSES.includes(current)) return null;
  return RANK[next] >= RANK[current] && next !== current ? next : null;
}

import { EventCode } from './types';

/**
 * Maps free-text carrier statuses to our event codes. Aggregators pass through
 * FedEx/DHL/UPS wording, so a keyword map works across them. Order matters:
 * the first match wins.
 */
const RULES: [RegExp, EventCode][] = [
  [/\b(rto|return(ed)? to (shipper|origin))\b/i, 'RTO'],
  [/\bout for delivery\b|\bwith delivery courier\b|\bon fedex vehicle for delivery\b/i, 'OUT_FOR_DELIVERY'],
  [/\bdelivered\b/i, 'DELIVERED'],
  [/\b(exception|held|hold|delay|refused|undeliverable|incorrect address|clearance delay)\b/i, 'EXCEPTION'],
  [/\b(customs|clearance|clearing)\b/i, 'CUSTOMS'],
  [/\b(picked up|pickup completed|shipment picked)\b/i, 'PICKED_UP'],
  [/\b(arrived|at destination|at local)\b/i, 'ARRIVED'],
  [/\b(in transit|departed|left|forwarded|processed|transit|on the way|dispatched)\b/i, 'IN_TRANSIT'],
  [/\b(booked|label created|shipment information sent|manifested|data received)\b/i, 'BOOKED'],
];

export function mapStatusText(text: string): EventCode {
  for (const [re, code] of RULES) if (re.test(text)) return code;
  return 'OTHER';
}

export const CATEGORIES = ['DELAY', 'DAMAGE', 'LOST', 'SHORT_DELIVERY', 'WRONG_DELIVERY', 'PICKUP', 'BILLING', 'CUSTOMS', 'OTHER'];
export const PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];
export const TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER', 'RESOLVED', 'CLOSED'];
export const SOURCES = ['PHONE', 'WALK_IN', 'WEBSITE', 'EMAIL', 'WHATSAPP', 'REFERRAL', 'EXISTING_CUSTOMER', 'OTHER'];
export const STAGES = ['NEW', 'CONTACTED', 'QUOTED', 'NEGOTIATION', 'WON', 'LOST'];
export const MODES = ['CALL', 'VISIT', 'MEETING', 'EMAIL', 'WHATSAPP'];
export const label = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
/** Value for a datetime-local input, in local time. */
export const localInput = (d: Date) => new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

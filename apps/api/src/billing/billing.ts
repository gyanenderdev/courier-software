import { z } from 'zod';
import { istDay } from '../reports/aggregate';

/** Customer-wise billing switches, kept in Customer.settings.billing. */
export const BillingSettingsSchema = z.object({
  invoiceCycle: z.enum(['NONE', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY']).default('NONE'),
  autoInvoice: z.boolean().default(false),
  /** Invoice series for auto invoices; the company's first active series when empty. */
  seriesId: z.string().nullish(),
  /** Unpaid invoice older than this many days stops (or holds) new bookings; 0 = off. */
  agingLimitDays: z.coerce.number().int().min(0).max(365).default(0),
  /** What to do when credit limit or aging limit is crossed. */
  limitAction: z.enum(['BLOCK', 'HOLD', 'CONFIRM']).default('BLOCK'),
  /** Weekly outstanding statement email to the customer. */
  emailOutstanding: z.boolean().default(false),
});
export type BillingSettings = z.infer<typeof BillingSettingsSchema>;

export function billingSettings(settings: unknown): BillingSettings {
  const raw = (settings && typeof settings === 'object' ? (settings as Record<string, unknown>).billing : undefined) ?? {};
  const r = BillingSettingsSchema.safeParse(raw);
  return r.success ? r.data : BillingSettingsSchema.parse({});
}

const ymd = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

/**
 * The last finished billing period on `today` (India date, YYYY-MM-DD) for a cycle,
 * or null for NONE. Weekly = Mon–Sun; fortnightly = 1–15 / 16–end; monthly = calendar month.
 */
export function lastClosedPeriod(cycle: BillingSettings['invoiceCycle'], today: string): { from: string; to: string } | null {
  const [y, m, d] = today.split('-').map(Number);
  if (cycle === 'MONTHLY') return { from: ymd(y, m - 2, 1), to: ymd(y, m - 1, 0) };
  if (cycle === 'FORTNIGHTLY') return d > 15 ? { from: ymd(y, m - 1, 1), to: ymd(y, m - 1, 15) } : { from: ymd(y, m - 2, 16), to: ymd(y, m - 1, 0) };
  if (cycle === 'WEEKLY') {
    const t = new Date(`${today}T00:00:00Z`);
    const dow = (t.getUTCDay() + 6) % 7; // Monday = 0
    const lastSunday = new Date(t.getTime() - (dow + 1) * 86_400_000);
    return { from: istDayUtc(new Date(lastSunday.getTime() - 6 * 86_400_000)), to: istDayUtc(lastSunday) };
  }
  return null;
}
const istDayUtc = (d: Date) => d.toISOString().slice(0, 10);

/** India-time date of a moment, for the job. */
export const todayIst = (now = new Date()) => istDay(now);

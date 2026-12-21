/** When a customer's automatic report or statement is due (India time). */
export type Cycle = 'MANUALLY' | 'DAILY' | 'TWICE_A_DAY' | 'WEEKLY' | 'MONTHLY';
export interface Schedule { cycle?: Cycle | string | null; day?: string | null; time1?: string | null; time2?: string | null }

const IST = 330 * 60_000;
const DAYS = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

/** The IST wall-clock time hh:mm on the IST date of `day` (a UTC-midnight date), as a real moment. */
const at = (day: Date, hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return new Date(day.getTime() + (h * 60 + m) * 60_000 - IST);
};

/**
 * The latest moment of the schedule inside (since, until], or null. A missing
 * schedule uses `fallback`; MANUALLY never runs on its own.
 */
export function dueAt(s: Schedule | null | undefined, since: Date, until: Date, fallback: Schedule = { cycle: 'WEEKLY', day: 'MON', time1: '10:00' }): Date | null {
  const cfg = s?.cycle ? s : fallback;
  const cycle = cfg.cycle as Cycle;
  if (!cycle || cycle === 'MANUALLY') return null;
  const times = cycle === 'TWICE_A_DAY' ? [cfg.time1 || '10:00', cfg.time2 || '17:00'] : [cfg.time1 || '10:00'];
  const today = new Date(new Date(until.getTime() + IST).toISOString().slice(0, 10) + 'T00:00:00Z');
  let best: Date | null = null;
  for (let back = 0; back <= 2; back++) {
    const day = new Date(today.getTime() - back * 86_400_000);
    if (cycle === 'WEEKLY' && DAYS[day.getUTCDay()] !== (cfg.day || 'MON')) continue;
    if (cycle === 'MONTHLY' && day.getUTCDate() !== 1) continue;
    for (const t of times) {
      const m = at(day, t);
      if (m > since && m <= until && (!best || m > best)) best = m;
    }
  }
  return best;
}

/** The IST day before a moment, as [start, end] moments. */
export function previousIstDay(moment: Date): { from: Date; to: Date; label: string } {
  const day = new Date(new Date(moment.getTime() + IST).toISOString().slice(0, 10) + 'T00:00:00Z');
  const prev = new Date(day.getTime() - 86_400_000);
  return { from: new Date(prev.getTime() - IST), to: new Date(day.getTime() - IST - 1), label: prev.toISOString().slice(0, 10) };
}

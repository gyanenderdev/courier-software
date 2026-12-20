/** India date (YYYY-MM-DD) for report filters. */
export const istToday = () => new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
export const monthStart = () => istToday().slice(0, 8) + '01';
export const qs = (o: Record<string, string | undefined>) => new URLSearchParams(Object.entries(o).filter(([, v]) => v) as [string, string][]).toString();

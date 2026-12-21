'use client';

import Link from 'next/link';
import { useEffect, useMemo, useState } from 'react';
import Shell from '@/components/Shell';
import { Badge, ErrorBox, useApi } from '@/components/ui';
import { can, fmt } from '@/lib/api';

/* ---------- helpers ---------- */

const IST = 330 * 60_000;
const ymd = (d: Date) => new Date(d.getTime() + IST).toISOString().slice(0, 10);
const shift = (s: string, days: number) => new Date(Date.parse(`${s}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
const n = (v: unknown) => Number(v ?? 0);
const inr = (v: unknown) => `₹${n(v).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const short = (v: unknown) => {
  const x = n(v);
  if (Math.abs(x) >= 1e7) return `${(x / 1e7).toFixed(2)} Cr`;
  if (Math.abs(x) >= 1e5) return `${(x / 1e5).toFixed(2)} L`;
  if (Math.abs(x) >= 1e3) return `${(x / 1e3).toFixed(1)} K`;
  return x.toLocaleString('en-IN', { maximumFractionDigits: 2 });
};
const num = (v: unknown) => n(v).toLocaleString('en-IN', { maximumFractionDigits: 2 });

type Preset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'lastMonth' | 'fy' | 'custom';
const PRESETS: [Preset, string][] = [
  ['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', '7 days'], ['30d', '30 days'], ['month', 'This month'], ['lastMonth', 'Last month'], ['fy', 'This FY'], ['custom', 'Custom'],
];
function presetRange(p: Preset): [string, string] {
  const t = ymd(new Date());
  switch (p) {
    case 'today': return [t, t];
    case 'yesterday': return [shift(t, -1), shift(t, -1)];
    case '7d': return [shift(t, -6), t];
    case '30d': return [shift(t, -29), t];
    case 'lastMonth': { const end = shift(t.slice(0, 8) + '01', -1); return [end.slice(0, 8) + '01', end]; }
    case 'fy': { const y = Number(t.slice(0, 4)) - (Number(t.slice(5, 7)) < 4 ? 1 : 0); return [`${y}-04-01`, t]; }
    default: return [t.slice(0, 8) + '01', t];
  }
}

const STATUS_ORDER = ['BOOKED', 'PICKED_UP', 'IN_SCANNED', 'BAGGED', 'MANIFESTED', 'IN_TRANSIT', 'OUT_FOR_DELIVERY', 'ON_HOLD'];

/* ---------- small pieces ---------- */

function Change({ value, invert }: { value: unknown; invert?: boolean }) {
  if (value === null || value === undefined) return <span className="chg flat">new</span>;
  const v = n(value);
  const up = v > 0;
  const good = invert ? !up : up;
  return <span className={`chg ${v === 0 ? 'flat' : good ? 'up' : 'down'}`}>{v === 0 ? '–' : up ? '▲' : '▼'} {Math.abs(v)}%</span>;
}

function Kpi({ label, value, sub, change, href }: { label: string; value: string; sub?: string; change?: unknown; href?: string }) {
  const body = (
    <>
      <div className="k-label">{label}</div>
      <div className="k-value">{value}</div>
      <div className="k-sub">{change !== undefined && <Change value={change} />} {sub}</div>
    </>
  );
  return href ? <Link href={href} className="dkpi">{body}</Link> : <div className="dkpi">{body}</div>;
}

type Metric = 'awbs' | 'weight' | 'sale' | 'profit';
const METRIC_LABEL: Record<Metric, string> = { awbs: 'AWBs', weight: 'Chargeable kg', sale: 'Sale (₹, excl. GST)', profit: 'Profit (₹)' };

/** Single-series column chart with hover tooltip; one axis, recessive grid. */
function TrendChart({ points, metric, unit }: { points: any[]; metric: Metric; unit: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 760, H = 220, L = 52, R = 8, T = 10, B = 26;
  const vals = points.map((p) => n(p[metric]));
  const max = Math.max(1, ...vals.map(Math.abs));
  const [nice, fracs] = (() => {
    const p = 10 ** Math.floor(Math.log10(max));
    const m = max / p;
    const top = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p;
    // Steps of 1, 2 or 5 so the axis reads in round numbers.
    return [top, m > 1 && m <= 2 ? [0, 0.25, 0.5, 0.75, 1] : [0, 0.2, 0.4, 0.6, 0.8, 1]] as const;
  })();
  const min = Math.min(0, ...vals);
  const lo = min < 0 ? -nice : 0;
  const y = (v: number) => T + (H - T - B) * (1 - (v - lo) / (nice - lo));
  const slot = (W - L - R) / Math.max(1, points.length);
  const bw = Math.max(2, Math.min(28, slot - 2));
  const ticks = fracs.map((f) => lo + (nice - lo) * f);
  const every = Math.ceil(points.length / 12);
  const label = (k: string) => (unit === 'month' ? new Date(`${k}-01`).toLocaleDateString('en-IN', { month: 'short', year: '2-digit' }) : k.slice(8) + '/' + k.slice(5, 7));
  const hp = hover !== null ? points[hover] : null;
  return (
    <div className="trend" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${METRIC_LABEL[metric]} by ${unit}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" />
            <text x={L - 6} y={y(t) + 4} className="axis" textAnchor="end">{short(t)}</text>
          </g>
        ))}
        {points.map((p, i) => {
          const v = vals[i];
          const x = L + slot * i + (slot - bw) / 2;
          const top = y(Math.max(v, 0)), bottom = y(Math.min(v, 0));
          return (
            <g key={p.key} onMouseEnter={() => setHover(i)}>
              <rect x={L + slot * i} y={T} width={slot} height={H - T - B} fill="transparent" />
              {v !== 0 && <rect x={x} y={top} width={bw} height={Math.max(1, bottom - top)} rx={Math.min(4, bw / 2)} className={`tbar ${v < 0 ? 'neg' : ''} ${hover === i ? 'on' : ''}`} />}
              {i % every === 0 && <text x={L + slot * i + slot / 2} y={H - 8} className="axis" textAnchor="middle">{label(p.key)}</text>}
            </g>
          );
        })}
      </svg>
      {hp && (
        <div className="tip" style={{ left: `${((L + slot * hover! + slot / 2) / W) * 100}%` }}>
          <b>{unit === 'month' ? label(hp.key) : fmt.date(hp.key)}</b>
          <div>AWBs <b>{hp.awbs}</b></div>
          <div>Weight <b>{num(hp.weight)} kg</b></div>
          {hp.sale !== undefined && <div>Sale <b>{inr(hp.sale)}</b></div>}
          {hp.profit !== undefined && <div>Profit <b>{inr(hp.profit)}</b></div>}
          <div>Delivered <b>{hp.delivered}</b></div>
        </div>
      )}
    </div>
  );
}

/** Ranked horizontal bars, one hue; the value text stays in the text ink. */
function BarList({ rows, by, hrefOf }: { rows: any[]; by: 'sale' | 'awbs'; hrefOf?: (r: any) => string | null }) {
  if (!rows?.length) return <div className="muted empty">No bookings in this period.</div>;
  const max = Math.max(1, ...rows.map((r) => n(r[by])));
  const total = rows.reduce((t, r) => t + n(r[by]), 0) || 1;
  return (
    <table className="barlist">
      <tbody>
        {rows.map((r) => {
          const href = hrefOf?.(r);
          return (
            <tr key={r.key} title={`${r.label}: ${r.awbs} AWBs · ${num(r.weight)} kg${r.sale !== undefined ? ` · ${inr(r.sale)}` : ''}`}>
              <td className="bl-name">{href ? <Link href={href}>{r.label}</Link> : r.label}</td>
              <td className="bl-bar"><span style={{ width: `${(n(r[by]) / max) * 100}%` }} className={r.key === 'OTHERS' ? 'other' : ''} /></td>
              <td className="r bl-val">{by === 'sale' ? inr(r.sale) : r.awbs}</td>
              <td className="r muted bl-pct">{Math.round((n(r[by]) / total) * 100)}%</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

/** 100% bar for a two-to-four-way split, with a legend so identity is never color alone. */
function Split({ rows, by }: { rows: any[]; by: 'sale' | 'awbs' }) {
  const total = rows.reduce((t, r) => t + n(r[by]), 0);
  if (!total) return <div className="muted empty">–</div>;
  return (
    <div>
      <div className="split">{rows.map((r, i) => <span key={r.key} className={`s${i + 1}`} style={{ flexGrow: n(r[by]) }} title={`${r.label}: ${Math.round((n(r[by]) / total) * 100)}%`} />)}</div>
      <div className="legend">{rows.map((r, i) => <span key={r.key}><i className={`s${i + 1}`} />{r.label} <b>{Math.round((n(r[by]) / total) * 100)}%</b></span>)}</div>
    </div>
  );
}

/* ---------- page ---------- */

const TABS: [string, string][] = [['customers', 'Customers'], ['services', 'Services'], ['vendors', 'Vendors'], ['destinations', 'Destinations'], ['hubs', 'Hubs']];

export default function Dashboard() {
  const [preset, setPreset] = useState<Preset>('month');
  const [range, setRange] = useState<[string, string]>(() => presetRange('month'));
  const [hubId, setHubId] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [metric, setMetric] = useState<Metric>('awbs');
  const [tab, setTab] = useState('customers');
  const [auto, setAuto] = useState(false);
  const hubs = useApi<any[]>(can('hubs:view') ? '/hubs' : null);
  const services = useApi<any[]>(can('services:view') ? '/services' : null);

  const qs = new URLSearchParams({ from: range[0], to: range[1], ...(hubId ? { hubId } : {}), ...(serviceId ? { serviceId } : {}) }).toString();
  const { data: d, error, loading, reload } = useApi<any>(`/dashboard?${qs}`);

  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => void reload(), 60_000);
    return () => clearInterval(t);
  }, [auto, reload]);

  const pick = (p: Preset) => {
    setPreset(p);
    if (p !== 'custom') setRange(presetRange(p));
  };
  const by: 'sale' | 'awbs' = d?.showMoney ? 'sale' : 'awbs';
  const k = d?.kpis ?? {};
  const tabs = useMemo(() => TABS.filter(([key]) => d?.breakdowns?.[key]), [d]);
  const awbList = (extra: Record<string, string>) => `/shipments?${new URLSearchParams({ from: range[0], to: range[1], ...extra })}`;
  const hrefOf = (r: any) => (r.key === 'OTHERS' || r.key === '-' ? null : tab === 'customers' ? awbList({ customerId: r.key }) : null);
  const pipelineTotal = STATUS_ORDER.reduce((t, s) => t + n(d?.pipeline?.[s]), 0);

  return (
    <Shell title="Dashboard">
      <div className="dash-head">
        <h1>Dashboard</h1>
        <div className="muted small">{d ? `Updated ${fmt.dateTime(d.asOf)}` : loading ? 'Loading…' : ''}</div>
      </div>

      <div className="dash-filters panel">
        <div className="seg">
          {PRESETS.map(([p, l]) => <button key={p} className={preset === p ? 'on' : ''} onClick={() => pick(p)}>{l}</button>)}
        </div>
        <label>From<input type="date" value={range[0]} onChange={(e) => { setPreset('custom'); setRange([e.target.value, range[1]]); }} /></label>
        <label>To<input type="date" value={range[1]} onChange={(e) => { setPreset('custom'); setRange([range[0], e.target.value]); }} /></label>
        {hubs.data && (
          <label>Hub<select value={hubId} onChange={(e) => setHubId(e.target.value)}><option value="">All hubs</option>{hubs.data.map((h) => <option key={h.id} value={h.id}>{h.code} · {h.name}</option>)}</select></label>
        )}
        {services.data && (
          <label>Service<select value={serviceId} onChange={(e) => setServiceId(e.target.value)}><option value="">All services</option>{services.data.map((s) => <option key={s.id} value={s.id}>{s.code}</option>)}</select></label>
        )}
        <label className="chk"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />Auto refresh</label>
        <button onClick={() => void reload()} disabled={loading}>{loading ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      <ErrorBox error={error} />

      {d && (
        <>
          <div className="today-strip">
            <span className="muted">Today</span>
            <Link href={awbList({ from: d.today.date, to: d.today.date })}><b>{d.today.booked}</b> booked</Link>
            <span><b>{d.today.inScanned}</b> in-scanned</span>
            <span><b>{d.today.manifested}</b> manifested</span>
            <span><b>{d.today.delivered}</b> delivered</span>
            <span className="muted small push">vs {fmt.date(d.previous.from)} – {fmt.date(d.previous.to)}</span>
          </div>

          <div className="dkpis">
            <Kpi label="AWBs" value={num(k.awbs)} change={k.awbsChange} sub={`${num(k.pieces)} pcs · ${k.customers} customers`} href={awbList({})} />
            <Kpi label="Chargeable weight" value={`${short(k.weight)} kg`} change={k.weightChange} sub={`avg ${num(k.avgWeight)} kg / AWB`} />
            {d.showMoney && <Kpi label="Sale (excl. GST)" value={inr(k.sale)} change={k.saleChange} sub={`${inr(k.perKg)} / kg · ${inr(k.perAwb)} / AWB`} />}
            {d.showCost && <Kpi label="Profit" value={inr(k.profit)} change={k.profitChange} sub={`margin ${num(k.marginPct)}%${k.noCost ? ` · ${k.noCost} without cost` : ''}`} />}
            <Kpi label="Delivered" value={`${num(k.deliveredPct)}%`} sub={`${k.delivered} AWBs${k.avgTransitDays !== null ? ` · avg ${k.avgTransitDays} days` : ''}`} />
            <Kpi label="On time (TAT)" value={k.onTimePct === null ? '–' : `${num(k.onTimePct)}%`} sub={`${k.rto} RTO · ${k.cancelled} cancelled`} />
          </div>

          <div className="dash-grid">
            <div className="panel span2">
              <div className="panel-head">
                <h2>Trend by {d.trend.unit}</h2>
                <div className="seg small">
                  {(['awbs', 'weight', ...(d.showMoney ? ['sale'] : []), ...(d.showCost ? ['profit'] : [])] as Metric[]).map((m) => (
                    <button key={m} className={metric === m ? 'on' : ''} onClick={() => setMetric(m)}>{METRIC_LABEL[m]}</button>
                  ))}
                </div>
              </div>
              <TrendChart points={d.trend.points} metric={metric} unit={d.trend.unit} />
            </div>

            <div className="panel">
              <h2>Needs attention</h2>
              <ul className="alerts">
                {d.exceptions.map((x: any) => (
                  <li key={x.key} className={x.count ? x.level : 'clear'}>
                    <span className="ico" aria-hidden>{x.count ? (x.level === 'high' ? '!' : x.level === 'medium' ? '•' : 'i') : '✓'}</span>
                    <Link href={x.href}>{x.label}</Link>
                    <span className="cnt">{x.count}{x.amount !== undefined && x.count ? <small> · {inr(x.amount)}</small> : null}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div className="panel span3">
              <div className="panel-head">
                <h2>Live pipeline</h2>
                <span className="muted small">{pipelineTotal} open AWBs (all dates)</span>
              </div>
              <div className="pipe">
                {STATUS_ORDER.map((s) => (
                  <Link key={s} href={`/shipments?status=${s}`} className={`pipe-step ${s}`}>
                    <span className="muted">{s.replace(/_/g, ' ')}</span>
                    <b>{n(d.pipeline[s])}</b>
                    <i style={{ width: `${pipelineTotal ? (n(d.pipeline[s]) / pipelineTotal) * 100 : 0}%` }} />
                  </Link>
                ))}
              </div>
            </div>

            <div className="panel span2">
              <div className="panel-head">
                <h2>Top {tabs.find(([t]) => t === tab)?.[1].toLowerCase() ?? ''}</h2>
                <div className="seg small">{tabs.map(([t, l]) => <button key={t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{l}</button>)}</div>
              </div>
              <BarList rows={d.breakdowns[tab] ?? []} by={by} hrefOf={hrefOf} />
            </div>

            <div className="panel">
              <h2>Shipment mix</h2>
              <div className="mix">
                <div className="muted small">Documents vs parcels</div>
                <Split rows={d.breakdowns.docType} by={by} />
                <div className="muted small">Payment mode</div>
                <Split rows={d.breakdowns.paymentMode.slice(0, 4)} by={by} />
                <div className="muted small">International / domestic</div>
                <Split rows={[{ key: 'I', label: 'International', awbs: k.intl }, { key: 'D', label: 'Domestic', awbs: n(k.awbs) - n(k.intl) }]} by="awbs" />
              </div>
            </div>

            {d.receivables && (
              <div className="panel span3 recv">
                <div className="panel-head">
                  <h2>Receivables</h2>
                  <Link href="/reports/fixed" className="small">Outstanding report →</Link>
                </div>
                <div className="recv-grid">
                  <div>
                    <div className="k-label">Outstanding</div>
                    <div className="k-value">{inr(d.receivables.outstanding)}</div>
                    <div className="k-sub">{d.receivables.openInvoices} open invoices</div>
                    <div className="k-label mt">In this period</div>
                    <div className="k-sub">Invoiced <b>{inr(d.receivables.invoiced)}</b> ({d.receivables.invoices})</div>
                    <div className="k-sub">Collected <b>{inr(d.receivables.collected)}</b> ({d.receivables.receipts})</div>
                  </div>
                  <div>
                    <div className="k-label">Ageing</div>
                    {(['0-30', '31-60', '61-90', '90+'] as const).map((b, i) => {
                      const v = n(d.receivables.ageing[b]);
                      const tot = n(d.receivables.outstanding) || 1;
                      return (
                        <div key={b} className="age-row">
                          <span>{b} days</span>
                          <span className="bl-bar"><span className={`age a${i}`} style={{ width: `${(v / tot) * 100}%` }} /></span>
                          <span className="r">{inr(v)}</span>
                        </div>
                      );
                    })}
                  </div>
                  <div>
                    <div className="k-label">Top debtors</div>
                    {d.receivables.topDebtors.length === 0 && <div className="muted empty">Nothing due.</div>}
                    <table className="compact">
                      <tbody>
                        {d.receivables.topDebtors.map((c: any) => (
                          <tr key={c.id}><td><Link href={`/customers/form?id=${c.id}`}>{c.name}</Link></td><td className="r">{inr(c.amount)}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            <div className="panel span3">
              <div className="panel-head">
                <h2>Latest bookings</h2>
                <Link href="/shipments" className="small">All AWBs →</Link>
              </div>
              <table className="compact">
                <thead><tr><th>AWB</th><th>Date</th><th>Customer</th><th>Service</th><th>Destination</th><th className="r">Chg Wt</th><th>Status</th></tr></thead>
                <tbody>
                  {d.recent.map((s: any) => (
                    <tr key={s.id}>
                      <td><Link href={`/shipments/${s.awbNo}`}>{s.awbNo}</Link></td>
                      <td>{fmt.date(s.bookingDate)}</td>
                      <td>{s.customer.name}</td>
                      <td>{s.service.code}</td>
                      <td>{[s.destCity, s.destCountry].filter(Boolean).join(', ')}</td>
                      <td className="r">{fmt.kg(s.chargeableWeight)}</td>
                      <td><Badge value={s.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </Shell>
  );
}

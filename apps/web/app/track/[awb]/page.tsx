'use client';

import { useParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { API_URL, fmt } from '@/lib/api';

/** Public tracking page: /track/<AWB>. No login. */
export default function Track() {
  const { awb } = useParams<{ awb: string }>();
  const [s, setS] = useState<any>(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    fetch(`${API_URL}/tracking/public/${encodeURIComponent(awb)}`)
      .then(async (r) => (r.ok ? setS(await r.json()) : setErr('AWB not found')))
      .catch(() => setErr('Could not load tracking'));
  }, [awb]);
  return (
    <div style={{ maxWidth: 640, margin: '40px auto', padding: '0 16px' }}>
      <h1>Track shipment {awb}</h1>
      {err && <div className="error">{err}</div>}
      {s && (
        <div className="panel">
          <p><span className={`badge ${s.status}`}>{s.status.replace(/_/g, ' ')}</span> · {s.originCountry} → {s.destCity ?? ''} {s.destCountry} · {s.pieces} pcs · booked {fmt.date(s.bookingDate)}</p>
          <ul className="timeline">
            {s.events.map((e: any, i: number) => (
              <li key={i}><b>{e.description}</b>{e.location ? ` · ${e.location}` : ''}<br /><span className="muted">{fmt.dateTime(e.eventAt)}</span></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

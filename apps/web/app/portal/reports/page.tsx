'use client';

import { useEffect, useState } from 'react';
import PortalShell from '@/components/PortalShell';
import ReportRunner from '@/components/ReportRunner';
import { ErrorBox, useApi } from '@/components/ui';

/** Reports the office ticked "Customer portal" on; only this customer's AWBs, no cost columns. */
export default function PortalReports() {
  const list = useApi<{ id: string; name: string }[]>('/portal/reports');
  const [id, setId] = useState('');
  useEffect(() => { if (!id && list.data?.length) setId(list.data[0].id); }, [list.data, id]);
  return (
    <PortalShell title="Reports">
      <h1>Reports</h1>
      <ErrorBox error={list.error} />
      {list.data && !list.data.length && <div className="panel muted">No reports have been shared with you yet.</div>}
      {!!list.data?.length && (
        <div className="panel row compact">
          <label style={{ minWidth: 320 }}>Report<select value={id} onChange={(e) => setId(e.target.value)}>{list.data.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        </div>
      )}
      {id && <ReportRunner key={id} base="/portal/reports" id={id} portal />}
    </PortalShell>
  );
}

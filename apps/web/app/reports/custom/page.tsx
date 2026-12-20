'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import ReportRunner from '@/components/ReportRunner';
import ReportTabs from '@/components/ReportTabs';
import Shell from '@/components/Shell';
import { ErrorBox, useApi } from '@/components/ui';
import { can } from '@/lib/api';

/** Custom reports made in the report builder (ITD "Reports" menu: the 59 Report Master links). */
export default function CustomReports() {
  const list = useApi<any[]>('/report-builder/reports');
  const [id, setId] = useState('');
  useEffect(() => { setId(new URLSearchParams(window.location.search).get('id') ?? ''); }, []);
  useEffect(() => { if (!id && list.data?.length) setId(list.data.filter((r) => r.active)[0]?.id ?? ''); }, [list.data, id]);
  const pick = (v: string) => { setId(v); window.history.replaceState(null, '', `/reports/custom?id=${v}`); };

  return (
    <Shell title="Custom reports">
      <h1>Reports</h1>
      <ReportTabs />
      <ErrorBox error={list.error} />
      <div className="panel row compact">
        <label style={{ minWidth: 320 }}>Report<select value={id} onChange={(e) => pick(e.target.value)}>
          {!id && <option value="">Select…</option>}
          {list.data?.map((r) => <option key={r.id} value={r.id}>{r.name}{r.active ? '' : ' (inactive)'}</option>)}
        </select></label>
        <div className="spacer" />
        {can('reports:update') && <Link href="/reports/builder">Design reports →</Link>}
      </div>
      {list.data && !list.data.length && <div className="panel muted">No custom reports yet.{can('reports:create') && <> Make one in the <Link href="/reports/builder">report builder</Link>.</>}</div>}
      {id && <ReportRunner key={id} base="/report-builder/reports" id={id} canExport={can('reports:export')} />}
    </Shell>
  );
}

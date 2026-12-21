'use client';

import { FormEvent, useEffect, useState } from 'react';
import PortalShell from '@/components/PortalShell';
import { Badge, ErrorBox, useAction, useApi } from '@/components/ui';
import { api, fmt, upload } from '@/lib/api';

const LABEL: Record<string, string> = { GSTIN: 'GSTIN', PAN: 'PAN', AADHAAR: 'Aadhaar', PASSPORT: 'Passport', VOTER_ID: 'Voter ID', OTHER: 'Other' };

/** Customer KYC: type, number and document; staff verify it. */
export default function PortalKyc() {
  const k = useApi<any>('/portal/kyc');
  const [type, setType] = useState('');
  const [number, setNumber] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [done, setDone] = useState(false);
  const save = useAction();
  const kyc = k.data?.kyc;
  useEffect(() => { if (kyc) { setType(kyc.type); setNumber(kyc.number); } }, [kyc]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const t = type || 'GSTIN';
    const n = number;
    const r = await save.run(() => (file ? upload('/portal/kyc', file, { type: t, number: n }) : api('/portal/kyc', { body: { type: t, number: n } })));
    if (r) { setDone(true); setFile(null); await k.reload(); window.dispatchEvent(new Event('portal-me-changed')); }
  }

  return (
    <PortalShell title="KYC">
      <h1>KYC</h1>
      <ErrorBox error={k.error} />
      {k.data?.required && <div className="panel warn">Please submit your KYC to continue using the portal.</div>}
      {kyc && (
        <div className="panel">
          <div className="row"><b>{LABEL[kyc.type] ?? kyc.type}</b> {kyc.number} <Badge value={kyc.status} /></div>
          <p className="muted">Submitted {fmt.dateTime(kyc.submittedAt)}{kyc.reviewedAt ? ` · checked ${fmt.dateTime(kyc.reviewedAt)}` : ''}</p>
          {kyc.status === 'REJECTED' && kyc.note && <p className="neg">Rejected: {kyc.note}</p>}
          {kyc.status === 'SUBMITTED' && <p>We are checking your KYC. You can use the portal meanwhile.</p>}
        </div>
      )}
      {done && <div className="panel ok">Thank you. Your KYC is submitted.</div>}
      {kyc?.status !== 'VERIFIED' && k.data && (
        <form className="panel" onSubmit={submit}>
          <h2>{kyc ? 'Submit again' : 'Submit KYC'}</h2>
          <div className="row">
            <label>KYC type *<select value={type || 'GSTIN'} onChange={(e) => setType(e.target.value)}>{(k.data.types as string[]).map((t) => <option key={t} value={t}>{LABEL[t] ?? t}</option>)}</select></label>
            <label>KYC number *<input value={number} onChange={(e) => setNumber(e.target.value.toUpperCase())} required maxLength={30} /></label>
            <label>Document (JPG, PNG or PDF, max 5 MB){kyc?.hasDoc ? '' : ' *'}<input type="file" accept=".jpg,.jpeg,.png,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} required={!kyc?.hasDoc} /></label>
          </div>
          <ErrorBox error={save.error} />
          <div className="row"><button className="primary" disabled={save.busy}>{save.busy ? 'Submitting…' : 'Submit KYC'}</button></div>
        </form>
      )}
    </PortalShell>
  );
}

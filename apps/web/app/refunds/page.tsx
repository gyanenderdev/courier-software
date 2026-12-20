'use client';

import EntryPage, { date, money } from '@/components/EntryPage';
import { useApi } from '@/components/ui';
import { can } from '@/lib/api';

const MODES = ['NEFT', 'UPI', 'CHEQUE', 'CASH', 'CARD', 'OTHER'];

/** ITD Accounts > Refund: money paid back to a customer (shows as a debit in their ledger). */
export default function Refunds() {
  const customers = useApi<{ items: any[] }>('/customers?pageSize=500');
  const banks = useApi<any[]>('/bank-accounts');
  const companies = useApi<any[]>(can('companies:view') ? '/companies' : null);
  return (
    <EntryPage
      title="Customer refunds" path="/refunds" perm="accounts"
      fields={[
        { key: 'customerId', label: 'Customer', type: 'select', required: true, options: (customers.data?.items ?? []).map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` })) },
        { key: 'companyId', label: 'Company', type: 'select', required: true, options: (companies.data ?? []).map((c) => ({ value: c.id, label: c.code })) },
        { key: 'bankAccountId', label: 'Paid from account', type: 'select', options: (banks.data ?? []).filter((b) => b.active).map((b) => ({ value: b.id, label: `${b.companyCode} · ${b.name} ${b.accountNo}` })) },
        { key: 'amount', label: 'Amount', type: 'number', required: true },
        { key: 'refundDate', label: 'Date', type: 'date', required: true },
        { key: 'mode', label: 'Mode', type: 'select', required: true, default: 'NEFT', options: MODES.map((m) => ({ value: m, label: m })) },
        { key: 'reference', label: 'UTR / cheque no.' },
        { key: 'notes', label: 'Particulars' },
      ]}
      cols={[
        { label: 'No.', value: (r) => r.refundNo }, { label: 'Date', value: (r) => date(r.refundDate) }, { label: 'Customer', value: (r) => r.customer?.name ?? '' },
        { label: 'Mode', value: (r) => r.mode }, { label: 'Reference', value: (r) => r.reference ?? '' },
        { label: 'Amount', value: (r) => money(r.amount), num: true }, { label: 'Particulars', value: (r) => r.notes ?? '' },
      ]}
    />
  );
}

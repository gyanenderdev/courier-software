'use client';

import SettingsForm, { Group } from '@/components/SettingsForm';
import { ErrorBox, useApi } from '@/components/ui';
import { can } from '@/lib/api';

/** ITD Service master and Vendor master: the long settings part of each form. */
export default function PartySettings({ kind, id, title, onClose }: { kind: 'service' | 'vendor'; id: string; title: string; onClose: () => void }) {
  const path = `/${kind === 'service' ? 'services' : 'vendors'}/${id}/settings`;
  const v = useApi<any>(path);
  const hubs = useApi<any[]>('/hubs');
  const staff = useApi<any[]>(can('awb:view') ? '/staff' : null);
  const hubOpts = (hubs.data ?? []).map((h) => ({ value: h.id, label: `${h.code} · ${h.name}` }));
  const staffOpts = (staff.data ?? []).map((u) => ({ value: u.id, label: u.name }));
  const yes = (o: string[]) => o.map((x) => ({ value: x, label: x }));

  const SERVICE: Group[] = [
    { title: 'Booking limits (checked on every new AWB)', fields: [
      { k: 'minActualWtPerAwb', label: 'Min actual wt / AWB (kg)', type: 'number' }, { k: 'maxActualWtPerAwb', label: 'Max actual wt / AWB (kg)', type: 'number' },
      { k: 'minChargeableWtPerAwb', label: 'Min chargeable wt / AWB', type: 'number' }, { k: 'maxChargeableWtPerAwb', label: 'Max chargeable wt / AWB', type: 'number' },
      { k: 'minPiecesPerAwb', label: 'Min pieces / AWB', type: 'number' }, { k: 'maxShipmentValue', label: 'Max shipment value', type: 'number' },
      { k: 'checkMaxShipmentValue', label: 'Check max shipment value', type: 'bool' }, { k: 'isHouseNoMandatory', label: 'House no. mandatory in address', type: 'bool' },
      { k: 'blockDescription', label: 'Blocked contents words', hint: 'comma separated, e.g. battery, liquid', wide: true },
    ] },
    { title: 'Service details', fields: [
      { k: 'serviceType', label: 'Service type', options: yes(['Express', 'Economy', 'Cargo', 'Self network', 'Ocean']) }, { k: 'hubId', label: 'Hub', options: hubOpts },
      { k: 'cutoffTime', label: 'Cut-off time', type: 'time' }, { k: 'labelSize', label: 'Label size', options: yes(['A4', '4x6', '4x4', 'A5']) },
      { k: 'currency', label: 'Currency' }, { k: 'trackingWebsite', label: 'Tracking website name' }, { k: 'trackingUrl', label: 'Tracking URL', wide: true },
      { k: 'hideForwardingNoOnWebsite', label: 'Hide forwarding no. on website', type: 'bool' }, { k: 'sendForwardingNo2', label: 'Send forwarding no. 2', type: 'bool' },
    ] },
    { title: 'GST, people & notes', fields: [
      { k: 'gstApplicable', label: 'GST applicable', type: 'bool' }, { k: 'gstNo', label: 'GST no.' },
      { k: 'csPersonId', label: 'CS person', options: staffOpts }, { k: 'billingPersonId', label: 'Billing person', options: staffOpts },
      { k: 'returnAddress', label: 'Return address', type: 'textarea' }, { k: 'notes', label: 'Notes', type: 'textarea' },
    ] },
  ];
  const VENDOR: Group[] = [
    { title: 'Contact', fields: [
      { k: 'email', label: 'Email' }, { k: 'phone', label: 'Phone' }, { k: 'address', label: 'Address', type: 'textarea' },
      { k: 'vendorType', label: 'Vendor type', options: yes(['Carrier', 'Aggregator', 'Forwarder', 'Agent', 'Expense']) }, { k: 'expenseType', label: 'Expense type' },
      { k: 'destinationHubId', label: 'Destination hub', options: hubOpts }, { k: 'forwarder', label: 'Forwarder' }, { k: 'accountNo', label: 'Account no.' }, { k: 'boxLabelName', label: 'Box label name' },
    ] },
    { title: 'Tax & terms', fields: [
      { k: 'gstApplicable', label: 'GST applicable', type: 'bool' }, { k: 'gstNo', label: 'GST no.' }, { k: 'gstPercent', label: 'GST %', type: 'number' },
      { k: 'tdsPercent', label: 'TDS %', type: 'number' }, { k: 'vatPercent', label: 'VAT %', type: 'number' }, { k: 'adminCharge', label: 'Admin charge', type: 'number' },
      { k: 'agingLimitDays', label: 'Ageing limit (days)', type: 'number' }, { k: 'currency', label: 'Currency' }, { k: 'incoterms', label: 'Incoterms' },
      { k: 'isSaleVendor', label: 'Sale vendor', type: 'bool' },
    ] },
    { title: 'Bank', fields: [
      { k: 'bankAccountName', label: 'Account name' }, { k: 'bankAccountNo', label: 'Account no.' }, { k: 'bankName', label: 'Bank' }, { k: 'bankIfsc', label: 'IFSC' },
    ] },
    { title: 'Pre-alert & tracking', fields: [
      { k: 'preAlertEmail', label: 'Pre-alert email', hint: 'comma for many' }, { k: 'preAlertCc', label: 'Pre-alert CC' }, { k: 'reportHead', label: 'Report head' },
      { k: 'maxAddressLineLength', label: 'Max address line length', type: 'number' }, { k: 'trackingUrl', label: 'Tracking URL', wide: true }, { k: 'notes', label: 'Notes', type: 'textarea' },
    ] },
  ];

  return (
    <div className="panel compact">
      <div className="row" style={{ marginBottom: 6 }}>
        <h2 style={{ margin: 0 }}>{title}</h2><div className="spacer" /><button type="button" onClick={onClose}>Close</button>
      </div>
      <ErrorBox error={v.error} />
      <SettingsForm groups={kind === 'service' ? SERVICE : VENDOR} value={v.data} path={path} canEdit={can(kind === 'service' ? 'services:update' : 'vendors:update')} />
    </div>
  );
}

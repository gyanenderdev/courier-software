'use client';

import { useState } from 'react';
import SettingsForm, { Group } from '@/components/SettingsForm';
import SwitchGrid from '@/components/SwitchGrid';
import { ErrorBox, useApi } from '@/components/ui';
import { api, can } from '@/lib/api';

/** ITD Service master and Vendor master: the long settings part of each form. */
export default function PartySettings({ kind, id, title, onClose }: { kind: 'service' | 'vendor'; id: string; title: string; onClose: () => void }) {
  const path = `/${kind === 'service' ? 'services' : 'vendors'}/${id}/settings`;
  const v = useApi<any>(path);
  const hubs = useApi<any[]>('/hubs');
  const staff = useApi<any[]>(can('awb:view') ? '/staff' : null);
  const hubOpts = (hubs.data ?? []).map((h) => ({ value: h.id, label: `${h.code} · ${h.name}` }));
  const staffOpts = (staff.data ?? []).map((u) => ({ value: u.id, label: u.name }));
  const yes = (o: string[]) => o.map((x) => ({ value: x, label: x }));
  const vendors = useApi<any[]>(kind === 'service' ? '/vendors' : null);
  const reports = useApi<any[]>(kind === 'vendor' && can('reports:view') ? '/report-builder/reports' : null);
  const vendorOpts = (vendors.data ?? []).map((x) => ({ value: x.id, label: x.code }));
  const reportOpts = (Array.isArray(reports.data) ? reports.data : []).map((x) => ({ value: x.id, label: x.name }));
  const n = (k: string, label: string) => ({ k, label, type: 'number' as const });
  const [tab, setTab] = useState<'settings' | 'switches'>('settings');
  const zoneBy = [{ value: 'STATE', label: 'State' }, { value: 'PINCODE', label: 'Pincode' }, { value: 'VENDOR', label: 'Vendor' }];
  const side = yes(['SALES', 'PURCHASE', 'BOTH']);
  const shipper: Group = { title: 'Default shipper (carrier APIs)', fields: [
    { k: 'defaultShipper.name', label: 'Name' }, { k: 'defaultShipper.company', label: 'Company' }, { k: 'defaultShipper.address1', label: 'Address 1' }, { k: 'defaultShipper.address2', label: 'Address 2' },
    { k: 'defaultShipper.address3', label: 'Address 3' }, { k: 'defaultShipper.pincode', label: 'Pincode' }, { k: 'defaultShipper.city', label: 'City' }, { k: 'defaultShipper.state', label: 'State' },
    { k: 'defaultShipper.countryCode', label: 'Country code' }, { k: 'defaultShipper.phone', label: 'Contact no.' }, { k: 'defaultShipper.email', label: 'Email' }, { k: 'defaultShipper.consigneeEmail', label: 'Consignee email' },
  ] };
  const apiCodes = [{ k: 'apiEnvelopeCode', label: 'API envelope code' }, { k: 'apiDoxCode', label: 'API DOX code' }, { k: 'apiNonDoxCode', label: 'API non-DOX code' }, { k: 'referenceName', label: 'Reference name' }];
  const zones: Group['fields'] = [
    { k: 'customerOriginZoneBy', label: 'Customer origin zones by', options: zoneBy }, { k: 'vendorOriginZoneBy', label: 'Vendor origin zones by', options: zoneBy },
    { k: 'customerDestZoneBy', label: 'Customer destination zones by', options: zoneBy }, { k: 'vendorDestZoneBy', label: 'Vendor destination zones by', options: zoneBy },
  ];
  const limits = [
    n('minActualWtPerPcs', 'Min actual wt / PCS'), n('maxActualWtPerPcs', 'Max actual wt / PCS'), n('minVolWtPerPcs', 'Min volume wt / PCS'), n('maxVolWtPerPcs', 'Max volume wt / PCS'),
    n('minActualWtPerAwb', 'Min actual wt / AWB (kg)'), n('maxActualWtPerAwb', 'Max actual wt / AWB (kg)'),
  ];

  const SERVICE: Group[] = [
    { title: 'Booking limits (checked on every new AWB)', fields: [
      ...limits, n('minVolWtPerAwb', 'Min volume wt / AWB'), n('maxVolWtPerAwb', 'Max volume wt / AWB'),
      { k: 'minChargeableWtPerAwb', label: 'Min chargeable wt / AWB', type: 'number' }, { k: 'maxChargeableWtPerAwb', label: 'Max chargeable wt / AWB', type: 'number' },
      { k: 'minPiecesPerAwb', label: 'Min pieces / AWB', type: 'number' }, n('maxPiecesPerAwb', 'Max pieces / AWB'), { k: 'maxShipmentValue', label: 'Max shipment value', type: 'number' },
      n('maxDimPerLine', 'Max dims per line item (cm)'),
      { k: 'checkMaxShipmentValue', label: 'Check max shipment value', type: 'bool' }, { k: 'isHouseNoMandatory', label: 'House no. mandatory in address', type: 'bool' },
      { k: 'skipLimitChecks', label: 'Do not check weight / dims / value / pcs', type: 'bool' },
      { k: 'blockDescription', label: 'Blocked contents words', hint: 'comma separated, e.g. battery, liquid', wide: true },
    ] },
    { title: 'Service details', fields: [
      { k: 'serviceType', label: 'Service type', options: yes(['Express', 'Economy', 'Cargo', 'Self network', 'Ocean']) }, { k: 'hubId', label: 'Hub', options: hubOpts },
      { k: 'cutoffTime', label: 'Cut-off time', type: 'time' }, { k: 'labelSize', label: 'Label size', options: yes(['A4', '4x6', '4x4', 'A5']) },
      { k: 'currency', label: 'Currency' }, { k: 'trackingWebsite', label: 'Tracking website name' }, { k: 'trackingUrl', label: 'Tracking URL', wide: true },
      { k: 'hideForwardingNoOnWebsite', label: 'Hide forwarding no. on website', type: 'bool' }, { k: 'sendForwardingNo2', label: 'Send forwarding no. 2 instead of 1', type: 'bool' },
    ] },
    { title: 'Carrier, label & invoice', fields: [
      { k: 'serviceCode', label: 'Service code' }, { k: 'receiverServiceCode', label: 'Receiver service code' }, { k: 'licenseLocation', label: 'License location' },
      { k: 'invoiceHead', label: 'Invoice head' }, { k: 'authLetterHead', label: 'Auth letter head' }, { k: 'packType', label: 'Pack type' },
      { k: 'apiProfile', label: 'API credentials profile', hint: 'env CARRIER_<PROFILE>_*' }, { k: 'pickupApiProfile', label: 'Pickup API credentials profile' },
      { k: 'accountNumbers', label: 'Account numbers' }, { k: 'bluedartProductCode', label: 'BlueDart product code' }, { k: 'bluedartSubProductCode', label: 'BlueDart sub-product code' },
      { k: 'logoUrl', label: 'Service logo URL' },
      { k: 'supportedVendorIds', label: 'Supported vendors', options: vendorOpts, multi: true, wide: true },
    ] },
    { title: 'Weight & zone settings', fields: [
      { k: 'chargeableWtPerLineSales', label: 'Chargeable weight per line item (sales)', type: 'bool' }, { k: 'chargeableWtPerLinePurchase', label: 'Chargeable weight per line item (purchase)', type: 'bool' },
      { k: 'roundOffPerLine', label: 'Round off per line item', type: 'bool' }, { k: 'parcelWiseDiscountedChgWt', label: 'Parcel-wise discounted chargeable weight', type: 'bool' },
      { k: 'skipManifestEventForDrs', label: "Don't check manifesting event for DRS", type: 'bool' },
      { k: 'zonesFromLocation', label: 'Fetch zones from location master', type: 'bool' }, { k: 'zonesFromState', label: 'Fetch zones from state master', type: 'bool' },
      { k: 'originZoneFromShipperCountry', label: 'Fetch origin zone from shipper country', type: 'bool' },
      ...zones,
      { k: 'parcelWiseFreightFor', label: 'Freight parcel wise for', options: side }, { k: 'averageWtFreightFor', label: 'Freight on average chg wt for', options: side },
      { k: 'pincodeZonesFor', label: 'Zones from pincodes for', options: side }, { k: 'singlePcRateWise', label: 'Single PC rate wise', options: side },
      { k: 'rateOriginPriorityCity', label: 'Rate origin priority city', options: side }, { k: 'rateDestPriorityCity', label: 'Rate destination priority city', options: side },
    ] },
    { title: 'More ITD service fields', fields: [
      { k: 'masterServiceType', label: 'Master service type', options: yes(['COMMERCIAL', 'COMMITTED', 'DUTY', 'IMPORT', 'OCEAN_FREIGHT', 'SELF']) },
      { k: 'internalApiServiceCode', label: 'Internal API service code' }, { k: 'bluedartPrinterLabelSize', label: 'BlueDart label size', options: yes(['1', '2', '3']) },
      n('trackingDaysOnWebsite', 'Tracking days on website'), { k: 'labelApiCurrency', label: 'Label API currency' }, { k: 'defaultNote', label: 'Default note' }, { k: 'defaultIncoterm', label: 'Default incoterm' },
      { k: 'blockedStates', label: 'States not allowed', hint: 'consignee states, comma separated', wide: true },
      { k: 'coVendorIds', label: 'Co-vendors', options: vendorOpts, multi: true, wide: true },
      ...apiCodes,
    ] },
    shipper,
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
    { title: 'Booking limits', fields: [
      ...limits, n('minChargeableWtPerAwb', 'Min chargeable wt / AWB'), n('maxChargeableWtPerAwb', 'Max chargeable wt / AWB'),
      n('minPiecesPerAwb', 'Min PCS / AWB'), n('maxPiecesPerAwb', 'Max PCS / AWB'), n('maxShipmentValue', 'Max shipment value'),
      n('maxAddressLineLength', 'Max consignee address line 1 length'), n('maxAddressLine2Length', 'Max address line 2 length'), n('maxAddressLine3Length', 'Max address line 3 length'),
    ] },
    { title: 'Carrier & label', fields: [
      { k: 'vendorHead', label: 'Vendor head' }, { k: 'authLetterHead', label: 'Auth letter head' }, { k: 'receiverVendorCode', label: 'Receiver vendor code' },
      { k: 'apiProfile', label: 'API credentials profile', hint: 'env CARRIER_<PROFILE>_*' }, { k: 'pickupApiProfile', label: 'Pickup API credentials profile' },
      { k: 'bluedartProductCode', label: 'BlueDart product code' }, { k: 'bluedartSubProductCode', label: 'BlueDart sub-product code' },
      n('vatPercentAwb', 'VAT % on AWB'), { k: 'logoUrl', label: 'Vendor logo URL' }, { k: 'trackingUrl', label: 'Tracking URL', wide: true },
    ] },
    { title: 'More ITD vendor fields', fields: [
      n('minVolWtPerAwb', 'Min volume wt / AWB'), n('maxVolWtPerAwb', 'Max volume wt / AWB'), n('maxDimPerLine', 'Max dims per line item (cm)'),
      { k: 'tatSource', label: 'Check TAT from', options: yes(['CUSTOMER_CONTRACT', 'VENDOR_CONTRACT', 'TAT_MASTER', 'EXPECTED_DELIVERY']) },
      { k: 'tatFrom', label: 'Count TAT from', options: yes(['BOOKING', 'DISPATCH', 'CO_COURIER_DISPATCH', 'INSCAN', 'FIRST_MANIFEST', 'CONNECTION']) },
      ...zones, { k: 'averageWtFreightFor', label: 'Freight on average chg wt for', options: side }, { k: 'singlePcRateWise', label: 'Single PC rate wise', options: side },
      { k: 'bluedartPackType', label: 'BlueDart pack type' }, { k: 'bluedartPrinterLabelSize', label: 'BlueDart label size', options: yes(['1', '2', '3']) }, ...apiCodes,
    ] },
    { title: 'Pickup emails to vendor', fields: [
      { k: 'pickupEmail.to', label: 'Pickup email to' }, { k: 'pickupEmail.cc', label: 'CC' }, { k: 'pickupEmail.config', label: 'Send from', options: yes(['BILLING', 'OPERATIONS']) }, { k: 'pickupEmail.subject', label: 'Subject', wide: true },
      { k: 'pickupEmail.body', label: 'Body', type: 'textarea' },
      { k: 'cancelPickupEmail.to', label: 'Cancel pickup email to' }, { k: 'cancelPickupEmail.cc', label: 'CC' }, { k: 'cancelPickupEmail.config', label: 'Send from', options: yes(['BILLING', 'OPERATIONS']) }, { k: 'cancelPickupEmail.subject', label: 'Subject', wide: true },
      { k: 'cancelPickupEmail.body', label: 'Body', type: 'textarea' },
    ] },
    shipper,
    { title: 'Pre-alert & custom report emails', fields: [
      { k: 'reportEmailConfig', label: 'Send from', options: yes(['BILLING', 'OPERATIONS']) }, { k: 'reportRange', label: 'Shipments', options: yes(['MONTHLY', 'LAST_TWO_MONTHS']) },
      { k: 'fromEmail', label: 'From email' }, { k: 'preAlertEmail', label: 'Pre-alert email', hint: 'comma for many' }, { k: 'preAlertCc', label: 'Pre-alert CC' }, { k: 'reportHead', label: 'Report head' },
      { k: 'sendPreAlertReport', label: 'Send pre-alert custom report auto email', type: 'bool' }, { k: 'preAlertReportId', label: 'Pre-alert report', options: reportOpts },
      { k: 'preAlertCycle', label: 'Pre-alert email cycle', options: yes(['ON_MANIFEST', 'DAILY', 'WEEKLY']) }, n('preAlertDay', 'Pre-alert day'), { k: 'preAlertTime', label: 'Pre-alert time', type: 'time' },
      { k: 'sendCustomReport', label: 'Send custom report auto email', type: 'bool' }, { k: 'customReportId', label: 'Custom report', options: reportOpts },
      { k: 'customEmailCycle', label: 'Custom email cycle', options: yes(['DAILY', 'WEEKLY', 'MONTHLY']) }, n('customEmailDay', 'Custom email day'), { k: 'customEmailTime', label: 'Custom email time', type: 'time' },
      { k: 'notes', label: 'Notes', type: 'textarea' },
    ] },
  ];

  return (
    <div className="panel compact">
      <div className="row" style={{ marginBottom: 6 }}>
        <h2 style={{ margin: 0 }}>{title}</h2><div className="spacer" /><button type="button" onClick={onClose}>Close</button>
      </div>
      <ErrorBox error={v.error} />
      <div className="tabs-inline">
        <button type="button" className={tab === 'settings' ? 'on' : ''} onClick={() => setTab('settings')}>Settings</button>
        <button type="button" className={tab === 'switches' ? 'on' : ''} onClick={() => setTab('switches')}>ITD switches</button>
      </div>
      {tab === 'settings' && <SettingsForm groups={kind === 'service' ? SERVICE : VENDOR} value={v.data} path={path} canEdit={can(kind === 'service' ? 'services:update' : 'vendors:update')} />}
      {tab === 'switches' && <SwitchGrid kind={kind} value={v.data?.switches} canEdit={can(kind === 'service' ? 'services:update' : 'vendors:update')} save={async (sw) => { const r = await api(`${path.replace('/settings', '/switches')}`, { method: 'PUT', body: sw }); await v.reload(); return r; }} />}
    </div>
  );
}

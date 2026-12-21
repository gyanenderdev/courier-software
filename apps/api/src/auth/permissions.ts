/**
 * Permission catalogue. A role holds a list of these keys; "*" means everything.
 * Module permissions follow "<module>:<action>", special ones are named explicitly.
 */
export const MODULES = [
  'users',
  'roles',
  'companies',
  'hubs',
  'customers',
  'vendors',
  'services',
  'zones',
  'contracts',
  'awb',
  'tracking',
  'manifest',
  'pickup',
  'drs',
  'transfer',
  'invoice',
  'accounts',
  'purchase',
  'crm',
  'reports',
  'notifications',
  'customs',
  'masters',
] as const;

export const ACTIONS = ['create', 'update', 'view', 'delete', 'history', 'export', 'import'] as const;

export const SPECIAL_PERMISSIONS = {
  'awb.vendor:view': 'See vendor, purchase rate and carrier details on an AWB',
  'awb.vendor:edit': 'Change the vendor/service after booking',
  'awb.weight:edit_after_inscan': 'Edit weight after in-scan',
  'awb.weight:manual': 'Type actual / volumetric / chargeable weight by hand on an AWB',
  'awb:inscan': 'In-scan shipments at hub',
  'awb:unlock': 'Edit an AWB that is invoiced or manifested',
  'awb:carrier_book': 'Push an AWB to the carrier / aggregator API',
  'awb.label:reprint': 'Reprint label',
  'awb:hold': 'Put AWBs on hold and release them',
  'awb:split': 'Split an AWB into parts (each part bagged / manifested on its own)',
  'awb.sales:edit': 'Change the sales billing of an AWB (manual freight, FSC, charges, discount, reverse total)',
  'manifest:unlock': 'Reopen a closed manifest',
  'invoice:unlock': 'Cancel / unlock an invoice',
  'invoice:einvoice': 'Generate and cancel GST e-invoice IRNs',
  'reports:profitability': 'See profit (sale - purchase) reports',
  'drs:pod_upload': 'Upload proof of delivery and close delivery results',
  'accounts:credit_override': 'Book AWBs for a customer who is over the credit limit',
  'portal:use': 'Customer portal login (only their own company data)',
  'audit:view': 'See the full audit log (who changed what, old and new values) of every module',
} as const;

export type Module = (typeof MODULES)[number];
export type Action = (typeof ACTIONS)[number];

export function allPermissionKeys(): string[] {
  const keys: string[] = [];
  for (const m of MODULES) for (const a of ACTIONS) keys.push(`${m}:${a}`);
  return [...keys, ...Object.keys(SPECIAL_PERMISSIONS)];
}

export function hasPermission(granted: readonly string[], required: string): boolean {
  if (granted.includes('*')) return true;
  if (granted.includes(required)) return true;
  // "awb:*" grants every awb action
  const [mod] = required.split(':');
  return granted.includes(`${mod}:*`);
}

/**
 * What a user may do: their role's rights plus the ones ticked on the user, minus the ones
 * unticked on the user. Superadmin ("*") keeps everything.
 */
export function effectivePermissions(role: unknown, extra: unknown, denied: unknown): string[] {
  const r = (Array.isArray(role) ? role : []) as string[];
  const add = (Array.isArray(extra) ? extra : []) as string[];
  const deny = new Set((Array.isArray(denied) ? denied : []) as string[]);
  if (r.includes('*')) return ['*'];
  if (!deny.size) return [...new Set([...r, ...add])];
  const expanded = allPermissionKeys().filter((k) => hasPermission(r, k));
  return [...new Set([...expanded, ...r.filter((k) => !k.endsWith(':*')), ...add])].filter((k) => !deny.has(k));
}

const crud = (m: Module, actions: Action[] = ['create', 'update', 'view']) => actions.map((a) => `${m}:${a}`);
const view = (...ms: Module[]) => ms.map((m) => `${m}:view`);

/** Default roles, matching the 11 roles in the current system. Editable after seeding. */
export const DEFAULT_ROLES: Record<string, { description: string; permissions: string[] }> = {
  Superadmin: { description: 'Everything', permissions: ['*'] },
  Director: {
    description: 'Full business access, no user admin',
    permissions: [
      'awb:*', 'manifest:*', 'pickup:*', 'drs:*', 'transfer:*', 'invoice:*', 'accounts:*', 'purchase:*', 'crm:*', 'tracking:*', 'contracts:*', 'customers:*', 'vendors:*',
      'services:*', 'zones:*', 'hubs:*', 'companies:*', 'reports:*', 'notifications:*', 'customs:*', 'masters:*', 'users:view', 'roles:view',
      ...Object.keys(SPECIAL_PERMISSIONS).filter((k) => k !== 'portal:use'),
    ],
  },
  Manager: {
    description: 'Operations + billing manager',
    permissions: [
      'awb:*', 'manifest:*', 'pickup:*', 'drs:*', 'transfer:*', 'invoice:*', 'accounts:*', 'purchase:*', 'crm:*', 'tracking:*', 'contracts:*', 'customers:*', 'reports:*', 'notifications:*', 'customs:*', 'masters:*',
      ...view('vendors', 'services', 'zones', 'hubs', 'companies', 'users'),
      'awb.vendor:view', 'awb.vendor:edit', 'awb.weight:edit_after_inscan', 'awb:inscan', 'awb:unlock',
      'awb:carrier_book', 'awb.label:reprint', 'manifest:unlock', 'reports:profitability', 'accounts:credit_override', 'awb.sales:edit', 'awb.weight:manual', 'invoice:einvoice', 'audit:view',
    ],
  },
  Supervisor: {
    description: 'Hub supervisor',
    permissions: [
      ...crud('awb'), 'awb:export', 'awb:import', ...crud('manifest'), 'manifest:export', ...crud('tracking'),
      ...crud('pickup'), ...crud('drs'), ...crud('transfer'), 'drs:pod_upload', ...crud('crm'), ...crud('customs'), 'customs:export',
      ...view('customers', 'services', 'zones', 'hubs', 'reports', 'masters'),
      'awb.vendor:view', 'awb:inscan', 'awb.weight:edit_after_inscan', 'awb:carrier_book', 'awb.label:reprint', 'awb:hold', 'awb.weight:manual',
    ],
  },
  Operation: {
    description: 'Operations staff',
    permissions: [
      ...crud('awb'), ...crud('manifest'), ...crud('tracking'),
      ...crud('pickup'), ...crud('drs'), ...crud('transfer'), 'drs:pod_upload', 'crm:create', 'crm:view', ...crud('customs'),
      ...view('customers', 'services', 'zones', 'hubs', 'masters'),
      'awb.vendor:view', 'awb:inscan', 'awb:carrier_book', 'awb.label:reprint',
    ],
  },
  'Data Entry': {
    description: 'Books AWBs',
    permissions: [...crud('awb'), 'awb:import', 'pickup:create', 'pickup:view', 'tracking:view', ...view('customers', 'services', 'zones', 'hubs', 'masters')],
  },
  Billing: {
    description: 'Invoicing and rates',
    permissions: [
      'awb:view', 'awb:export', ...crud('invoice'), 'invoice:export', ...crud('contracts'),
      ...crud('accounts'), 'accounts:export', ...crud('purchase'), 'purchase:export', 'purchase:import',
      ...view('customers', 'services', 'zones', 'vendors', 'companies', 'reports'), ...crud('masters'), 'masters:export', 'awb.vendor:view', 'crm:create', 'crm:view', 'awb.sales:edit', 'invoice:einvoice',
    ],
  },
  Sales: {
    description: 'Customers and rate quotes',
    permissions: [...crud('customers'), ...crud('crm'), 'crm:export', 'contracts:view', 'accounts:view', 'awb:view', 'tracking:view', ...view('services', 'zones', 'reports', 'masters')],
  },
  'Customer Services': {
    description: 'Tracking and customer queries',
    permissions: ['awb:view', ...crud('tracking'), ...crud('crm'), 'customers:view', 'invoice:view', 'accounts:view', 'pickup:create', 'pickup:view', 'drs:view', 'notifications:view', 'masters:view'],
  },
  // Field staff only see the sheets assigned to them (enforced in the services).
  'Pick Up Boy': { description: 'Field pickup', permissions: ['awb:view', 'tracking:create', 'tracking:view', 'pickup:view', 'pickup:update'] },
  // Customer-portal logins: no staff permissions at all, only the /portal API.
  Customer: { description: 'Customer portal user', permissions: ['portal:use'] },
  'Delivery Boy': { description: 'Field delivery', permissions: ['awb:view', 'tracking:create', 'tracking:view', 'drs:view', 'drs:update', 'drs:pod_upload'] },
};

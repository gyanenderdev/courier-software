import { session } from './api';

/** Customer logins carry only the portal permission; staff never see the portal. */
export const isPortalUser = () => !!session.user()?.permissions.includes('portal:use');

export const TICKET_TYPES: [string, string][] = [
  ['DELAY', 'Delay in delivery'], ['DAMAGE', 'Damaged parcel'], ['LOST', 'Parcel lost'], ['SHORT_DELIVERY', 'Short delivery'],
  ['WRONG_DELIVERY', 'Wrong delivery'], ['PICKUP', 'Pickup issue'], ['BILLING', 'Billing / invoice'], ['CUSTOMS', 'Customs'], ['OTHER', 'Other'],
];

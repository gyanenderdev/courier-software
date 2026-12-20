import { ForbiddenException } from '@nestjs/common';
import { AuthUser } from '../auth/decorators';
import { hasPermission } from '../auth/permissions';

/** True if the user may only see what is assigned to them (field staff). */
export function onlyOwn(user: AuthUser, managePermission: string): boolean {
  return !hasPermission(user.permissions, managePermission);
}

/** Throws unless the user can work at this hub (no hubs assigned = all hubs). */
export function assertHub(user: AuthUser, hubId: string) {
  if (user.permissions.includes('*') || user.hubIds.length === 0) return;
  if (!user.hubIds.includes(hubId)) throw new ForbiddenException('You are not assigned to this hub');
}

export const today = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};

export const yymmdd = () => new Date().toISOString().slice(2, 10).replace(/-/g, '');

import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';

export const PERMISSION_KEY = 'requiredPermission';
export const PUBLIC_KEY = 'isPublic';

/** Require a permission key (see permissions.ts) for a route. */
export const RequirePermission = (permission: string) => SetMetadata(PERMISSION_KEY, permission);

/** Route needs no login (login, public tracking, health). */
export const Public = () => SetMetadata(PUBLIC_KEY, true);

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: string;
  permissions: string[];
  hubIds: string[];
  customerId: string | null;
  /** service modes (AIR / SURFACE / OCEAN) this user may book; empty or missing = all */
  serviceModes?: string[];
}

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});

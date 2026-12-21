import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { AuthUser } from '../auth/decorators';

/**
 * Customer portal routes: a login tied to one customer (User.customerId) only.
 * Staff routes stay closed to these users because the Customer role has no other permission.
 */
@Injectable()
export class PortalGuard implements CanActivate {
  canActivate(ctx: ExecutionContext) {
    const user: AuthUser | undefined = ctx.switchToHttp().getRequest().user;
    if (!user?.customerId) throw new ForbiddenException('Customer portal login required');
    return true;
  }
}

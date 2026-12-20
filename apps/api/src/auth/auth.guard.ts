import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../prisma/prisma.service';
import { AuthUser, PERMISSION_KEY, PUBLIC_KEY } from './decorators';
import { effectivePermissions, hasPermission } from './permissions';

/**
 * Global guard: every route needs a valid bearer token unless marked @Public(),
 * and the user's role must hold the route's @RequirePermission() key.
 * The user and role are re-read on each request so a disabled user or changed
 * role takes effect immediately.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers['authorization'];
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException('Login required');

    let payload: { sub: string };
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw new UnauthorizedException('Session expired, please login again');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: { role: true, hubs: true },
    });
    if (!user || !user.active) throw new UnauthorizedException('User is disabled');
    if (user.validTill && user.validTill < new Date()) throw new UnauthorizedException('Login validity expired');
    if (user.onLeave) throw new UnauthorizedException('User is marked on leave');

    const authUser: AuthUser = {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role.name,
      permissions: effectivePermissions(user.role.permissions, user.extraPermissions, user.deniedPermissions),
      hubIds: user.hubs.map((h) => h.hubId),
      customerId: user.customerId,
      serviceModes: (user.awbServiceTypes as string[]) ?? [],
    };
    req.user = authUser;

    const required = this.reflector.getAllAndOverride<string | undefined>(PERMISSION_KEY, targets);
    if (required && !hasPermission(authUser.permissions, required)) {
      throw new ForbiddenException(`Missing permission: ${required}`);
    }
    return true;
  }
}

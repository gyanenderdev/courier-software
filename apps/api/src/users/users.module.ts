import { BadRequestException, Controller, Get, Module, Param, Patch, Post } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { allPermissionKeys } from '../auth/permissions';
import { audit } from '../common/audit';
import { ZodBody } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';

const password = z.string().min(10, 'Password must be at least 10 characters');
const UserSchema = z.object({
  email: z.string().email().transform((s) => s.toLowerCase()),
  name: z.string().trim().min(1),
  phone: z.string().optional(),
  password,
  roleId: z.string(),
  hubIds: z.array(z.string()).default([]),
  validTill: z.coerce.date().optional().nullable(),
  customerId: z.string().optional().nullable(),
  active: z.boolean().default(true),
});
const UpdateUserSchema = UserSchema.omit({ password: true }).partial().extend({ password: password.optional() });
const valid = new Set(allPermissionKeys());
const RoleSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().optional(),
  permissions: z.array(z.string()).refine((ps) => ps.every((p) => p === '*' || valid.has(p) || /^[a-z.]+:\*$/.test(p)), 'Unknown permission key'),
});

const userSelect = { id: true, email: true, name: true, phone: true, active: true, validTill: true, lastLoginAt: true, customerId: true, role: { select: { id: true, name: true } }, hubs: { select: { hubId: true } } } as const;

@Controller('users')
export class UsersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get() @RequirePermission('users:view')
  list() { return this.prisma.user.findMany({ select: userSelect, orderBy: { name: 'asc' } }); }

  @Post() @RequirePermission('users:create')
  async create(@ZodBody(UserSchema) b: z.infer<typeof UserSchema>, @CurrentUser() u: AuthUser) {
    const { password, hubIds, ...data } = b;
    const user = await this.prisma.user.create({
      data: { ...data, passwordHash: await bcrypt.hash(password, 12), hubs: { create: hubIds.map((hubId) => ({ hubId })) } },
      select: userSelect,
    });
    await audit(this.prisma, u.id, 'user', user.id, 'create');
    return user;
  }

  @Patch(':id') @RequirePermission('users:update')
  async update(@Param('id') id: string, @ZodBody(UpdateUserSchema) b: z.infer<typeof UpdateUserSchema>, @CurrentUser() u: AuthUser) {
    if (id === u.id && b.active === false) throw new BadRequestException("You can't disable yourself");
    const { password, hubIds, ...data } = b;
    const user = await this.prisma.$transaction(async (tx) => {
      if (hubIds) {
        await tx.userHub.deleteMany({ where: { userId: id } });
        await tx.userHub.createMany({ data: hubIds.map((hubId) => ({ userId: id, hubId })) });
      }
      return tx.user.update({
        where: { id },
        data: { ...data, passwordHash: password ? await bcrypt.hash(password, 12) : undefined },
        select: userSelect,
      });
    });
    await audit(this.prisma, u.id, 'user', id, 'update', { ...b, password: password ? '***' : undefined });
    return user;
  }
}

/** Names of active staff, for assigning pickup sheets and DRS. No emails or permissions. */
@Controller('staff')
export class StaffController {
  constructor(private readonly prisma: PrismaService) {}

  @Get() @RequirePermission('awb:view')
  list() {
    return this.prisma.user.findMany({
      where: { active: true, customerId: null },
      select: { id: true, name: true, role: { select: { name: true } }, hubs: { select: { hubId: true } } },
      orderBy: { name: 'asc' },
    });
  }
}

@Controller('roles')
export class RolesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get() @RequirePermission('roles:view')
  list() { return this.prisma.role.findMany({ orderBy: { name: 'asc' }, include: { _count: { select: { users: true } } } }); }

  @Post() @RequirePermission('roles:create')
  create(@ZodBody(RoleSchema) b: z.infer<typeof RoleSchema>) { return this.prisma.role.create({ data: b }); }

  @Patch(':id') @RequirePermission('roles:update')
  async update(@Param('id') id: string, @ZodBody(RoleSchema.partial()) b: Partial<z.infer<typeof RoleSchema>>, @CurrentUser() u: AuthUser) {
    const role = await this.prisma.role.findUniqueOrThrow({ where: { id } });
    if (role.name === 'Superadmin' && b.permissions && !b.permissions.includes('*')) throw new BadRequestException('Superadmin must keep all permissions');
    const r = await this.prisma.role.update({ where: { id }, data: b });
    await audit(this.prisma, u.id, 'role', id, 'update', b);
    return r;
  }
}

@Module({ controllers: [UsersController, RolesController, StaffController] })
export class UsersModule {}

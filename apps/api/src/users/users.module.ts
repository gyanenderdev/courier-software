import { fieldErrors, fmt } from '../common/validators';
import { checkKyc } from '../shipments/validation';
import { BadRequestException, Controller, Get, Module, NotFoundException, Param, Patch, Post, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import * as bcrypt from 'bcryptjs';
import { z } from 'zod';
import { AuthUser, CurrentUser, RequirePermission } from '../auth/decorators';
import { allPermissionKeys, effectivePermissions } from '../auth/permissions';
import { csvCell } from '../common/csv';
import { ZodQuery, patchOf } from '../common/zod';
import { MAX_UPLOAD_BYTES, StorageModule, StorageService } from '../storage/storage.service';
import { audit, auditChange } from '../common/audit';
import { ZodBody } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';

const password = z.string().min(10, 'Password must be at least 10 characters');
const permList = z.array(z.string()).max(500).refine((ps) => ps.every((p) => allPermissionKeys().includes(p)), 'Unknown permission key');
const dateOnly = z.coerce.date().optional().nullable();
const UserSchema = z.object({
  email: z.string().email().transform((s) => s.toLowerCase()),
  name: z.string().trim().min(1),
  phone: fmt('phone'),
  password,
  roleId: z.string(),
  hubIds: z.array(z.string()).default([]),
  validTill: z.coerce.date().optional().nullable(),
  customerId: z.string().optional().nullable(),
  active: z.boolean().default(true),
  companyId: z.string().optional().nullable(),
  birthDate: dateOnly,
  joiningDate: dateOnly,
  kycType: z.enum(['AADHAAR', 'PAN', 'PASSPORT', 'DL', 'VOTER']).optional().nullable(),
  kycNo: z.string().trim().max(30).optional().nullable(),
  onLeave: z.boolean().optional(),
  awbServiceTypes: z.array(z.enum(['AIR', 'SURFACE', 'OCEAN'])).optional(),
  extraPermissions: permList.optional(),
  deniedPermissions: permList.optional(),
});
const UpdateUserSchema = patchOf(UserSchema.omit({ password: true })).extend({ password: password.optional() });
const valid = new Set(allPermissionKeys());
const RoleSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().optional(),
  permissions: z.array(z.string()).refine((ps) => ps.every((p) => p === '*' || valid.has(p) || /^[a-z.]+:\*$/.test(p)), 'Unknown permission key'),
});

const userSelect = {
  id: true, email: true, name: true, phone: true, active: true, validTill: true, lastLoginAt: true, lastLogoutAt: true, customerId: true, createdAt: true,
  companyId: true, birthDate: true, joiningDate: true, kycType: true, kycNo: true, kycDocPath: true, photoPath: true, onLeave: true, awbServiceTypes: true,
  extraPermissions: true, deniedPermissions: true,
  role: { select: { id: true, name: true, permissions: true } }, hubs: { select: { hubId: true } },
} as const;
const UserList = z.object({ q: z.string().trim().max(80).optional(), roleId: z.string().optional(), hubId: z.string().optional(), status: z.enum(['active', 'inactive', 'leave']).optional(), staff: z.enum(['staff', 'portal']).optional() });
type Listed = { kycDocPath: string | null; photoPath: string | null; role: { permissions: unknown }; extraPermissions: unknown; deniedPermissions: unknown };
/** Files are served by their own endpoint; only say whether they exist. */
const shape = <T extends Listed>(u: T) => {
  const { kycDocPath, photoPath, ...rest } = u;
  return { ...rest, hasKycDoc: !!kycDocPath, hasPhoto: !!photoPath, effectivePermissions: effectivePermissions(u.role.permissions, u.extraPermissions, u.deniedPermissions) };
};
const send = (res: Response, name: string, rows: unknown[][]) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send('\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n'));
};

/** KYC number must match its type (Aadhaar 12 digits, PAN ABCDE1234F...). Driving licence is free text. */
function kycIssue(b: { kycType?: string | null; kycNo?: string | null }) {
  if (!b.kycType || !b.kycNo || b.kycType === 'DL') return;
  const r = checkKyc(b.kycType === 'VOTER' ? 'VOTER_ID' : b.kycType, b.kycNo);
  if (!r.ok) throw fieldErrors([{ path: 'kycNo', message: r.error }]);
  b.kycNo = r.value;
}

@Controller('users')
export class UsersController {
  constructor(private readonly prisma: PrismaService, private readonly storage: StorageService) {}

  private async find(q: z.infer<typeof UserList>) {
    const rows = await this.prisma.user.findMany({
      where: {
        roleId: q.roleId, hubs: q.hubId ? { some: { hubId: q.hubId } } : undefined,
        active: q.status === 'active' ? true : q.status === 'inactive' ? false : undefined, onLeave: q.status === 'leave' ? true : undefined,
        customerId: q.staff === 'staff' ? null : q.staff === 'portal' ? { not: null } : undefined,
        OR: q.q ? [{ name: { contains: q.q } }, { email: { contains: q.q.toLowerCase() } }, { phone: { contains: q.q } }] : undefined,
      },
      select: userSelect, orderBy: { name: 'asc' },
    });
    return rows.map(shape);
  }

  @Get() @RequirePermission('users:view')
  list(@ZodQuery(UserList) q: z.infer<typeof UserList>) { return this.find(q); }

  @Get('export.csv') @RequirePermission('users:export')
  async exportCsv(@ZodQuery(UserList) q: z.infer<typeof UserList>, @Res() res: Response) {
    const [rows, hubs] = await Promise.all([this.find(q), this.prisma.hub.findMany({ select: { id: true, code: true } })]);
    const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');
    send(res, 'users.csv', [
      ['Name', 'Email', 'Phone', 'Role', 'Hubs', 'Status', 'On leave', 'Login valid till', 'Birth date', 'Joining date', 'KYC type', 'KYC no.', 'Last login', 'Last logout', 'Created'],
      ...rows.map((u) => [u.name, u.email, u.phone ?? '', u.role.name, u.hubs.map((h) => hubs.find((x) => x.id === h.hubId)?.code ?? '').join(' '), u.active ? 'Active' : 'Inactive', u.onLeave ? 'Yes' : '', day(u.validTill), day(u.birthDate), day(u.joiningDate), u.kycType ?? '', u.kycNo ?? '', u.lastLoginAt?.toISOString() ?? '', u.lastLogoutAt?.toISOString() ?? '', day(u.createdAt)]),
    ]);
  }

  /** ITD "Export Permission": one row per user, one column per right (Y when they have it). */
  @Get('permissions.csv') @RequirePermission('users:export')
  async permissionsCsv(@ZodQuery(UserList) q: z.infer<typeof UserList>, @Res() res: Response) {
    const rows = await this.find(q);
    const keys = allPermissionKeys();
    send(res, 'user-permissions.csv', [['Name', 'Email', 'Role', ...keys], ...rows.map((u) => [u.name, u.email, u.role.name, ...keys.map((k) => (u.effectivePermissions.includes('*') || u.effectivePermissions.includes(k) ? 'Y' : ''))])]);
  }

  @Get(':id') @RequirePermission('users:view')
  async get(@Param('id') id: string) {
    const u = await this.prisma.user.findUnique({ where: { id }, select: userSelect });
    if (!u) throw new NotFoundException('User not found');
    return shape(u);
  }

  private async checkRefs(b: { roleId?: string; companyId?: string | null; hubIds?: string[] }) {
    if (b.roleId && !(await this.prisma.role.findUnique({ where: { id: b.roleId } }))) throw new BadRequestException('Role not found');
    if (b.companyId && !(await this.prisma.company.findUnique({ where: { id: b.companyId } }))) throw new BadRequestException('Company not found');
    if (b.hubIds?.length && (await this.prisma.hub.count({ where: { id: { in: b.hubIds } } })) !== new Set(b.hubIds).size) throw new BadRequestException('Hub not found');
  }

  @Post() @RequirePermission('users:create')
  async create(@ZodBody(UserSchema) b: z.infer<typeof UserSchema>, @CurrentUser() u: AuthUser) {
    await this.checkRefs(b);
    kycIssue(b);
    if (await this.prisma.user.findUnique({ where: { email: b.email } })) throw new BadRequestException('A user with this email already exists');
    const { password, hubIds, extraPermissions, deniedPermissions, awbServiceTypes, ...data } = b;
    const user = await this.prisma.user.create({
      data: {
        ...data, passwordHash: await bcrypt.hash(password, 12), hubs: { create: hubIds.map((hubId) => ({ hubId })) },
        extraPermissions: (extraPermissions ?? []) as any, deniedPermissions: (deniedPermissions ?? []) as any, awbServiceTypes: (awbServiceTypes ?? []) as any,
      },
      select: userSelect,
    });
    await audit(this.prisma, u.id, 'user', user.id, 'create', { ...b, password: '***' });
    return shape(user);
  }

  @Patch(':id') @RequirePermission('users:update')
  async update(@Param('id') id: string, @ZodBody(UpdateUserSchema) b: z.infer<typeof UpdateUserSchema>, @CurrentUser() u: AuthUser) {
    if (id === u.id && (b.active === false || b.onLeave)) throw new BadRequestException("You can't disable yourself");
    if (id === u.id && (b.deniedPermissions?.length || b.roleId)) throw new BadRequestException("You can't change your own rights");
    await this.checkRefs(b);
    kycIssue(b);
    const old = await this.prisma.user.findUnique({ where: { id }, select: userSelect });
    if (!old) throw new NotFoundException('User not found');
    const { password, hubIds, extraPermissions, deniedPermissions, awbServiceTypes, ...data } = b;
    const user = await this.prisma.$transaction(async (tx) => {
      if (hubIds) {
        await tx.userHub.deleteMany({ where: { userId: id } });
        await tx.userHub.createMany({ data: hubIds.map((hubId) => ({ userId: id, hubId })) });
      }
      return tx.user.update({
        where: { id },
        data: {
          ...data, passwordHash: password ? await bcrypt.hash(password, 12) : undefined,
          extraPermissions: extraPermissions as any, deniedPermissions: deniedPermissions as any, awbServiceTypes: awbServiceTypes as any,
        },
        select: userSelect,
      });
    });
    const view = (x: typeof user) => ({ ...x, role: x.role?.name ?? null, hubs: x.hubs.map((h) => h.hubId).sort().join(',') });
    const after = view(user) as Record<string, unknown>;
    const touched = Object.fromEntries(Object.keys(b).map((k) => (k === 'hubIds' ? 'hubs' : k === 'roleId' ? 'role' : k)).filter((k) => k in after).map((k) => [k, after[k]]));
    await auditChange(this.prisma, u.id, 'user', id, view(old), touched, 'update', password ? { passwordReset: true } : undefined);
    return shape(user);
  }

  /** KYC document or profile photo (jpg / png / pdf, 5 MB). */
  @Post(':id/files/:kind') @RequirePermission('users:update')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async upload(@Param('id') id: string, @Param('kind') kind: string, @UploadedFile() file: Express.Multer.File | undefined, @CurrentUser() u: AuthUser) {
    if (kind !== 'kyc' && kind !== 'photo') throw new BadRequestException('kind must be kyc or photo');
    if (!file) throw new BadRequestException('Attach a file (field name "file")');
    await this.get(id);
    const path = await this.storage.save('kyc', file.buffer, kind === 'photo' ? ['jpg', 'png'] : ['jpg', 'png', 'pdf']);
    const user = await this.prisma.user.update({ where: { id }, data: kind === 'kyc' ? { kycDocPath: path } : { photoPath: path }, select: userSelect });
    await audit(this.prisma, u.id, 'user', id, `upload_${kind}`);
    return shape(user);
  }

  @Get(':id/files/:kind') @RequirePermission('users:view')
  async download(@Param('id') id: string, @Param('kind') kind: string, @Res() res: Response) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: { kycDocPath: true, photoPath: true } });
    const path = kind === 'kyc' ? user?.kycDocPath : kind === 'photo' ? user?.photoPath : null;
    if (!path) throw new NotFoundException('No file');
    const f = await this.storage.read(path);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Content-Disposition', `inline; filename="${kind}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(f.data);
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
  async update(@Param('id') id: string, @ZodBody(patchOf(RoleSchema)) b: Partial<z.infer<typeof RoleSchema>>, @CurrentUser() u: AuthUser) {
    const role = await this.prisma.role.findUniqueOrThrow({ where: { id } });
    if (role.name === 'Superadmin' && b.permissions && !b.permissions.includes('*')) throw new BadRequestException('Superadmin must keep all permissions');
    const r = await this.prisma.role.update({ where: { id }, data: b });
    await audit(this.prisma, u.id, 'role', id, 'update', b);
    return r;
  }
}

@Module({ imports: [StorageModule], controllers: [UsersController, RolesController, StaffController] })
export class UsersModule {}

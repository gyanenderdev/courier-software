import { Controller, Get, Injectable, Module, Post, UnauthorizedException } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { JwtModule, JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { z } from 'zod';
import { ZodBody } from '../common/zod';
import { PrismaService } from '../prisma/prisma.service';
import { AuthGuard } from './auth.guard';
import { AuthUser, CurrentUser, Public } from './decorators';
import { allPermissionKeys, SPECIAL_PERMISSIONS } from './permissions';

const LoginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
  ) {}

  async login(email: string, password: string) {
    const user = await this.prisma.user.findUnique({ where: { email: email.toLowerCase() }, include: { role: true } });
    // Same message for unknown email and wrong password.
    const ok = user ? await bcrypt.compare(password, user.passwordHash) : false;
    if (!user || !ok || !user.active) throw new UnauthorizedException('Invalid email or password');
    if (user.validTill && user.validTill < new Date()) throw new UnauthorizedException('Login validity expired');
    await this.prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const accessToken = await this.jwt.signAsync({ sub: user.id });
    return {
      accessToken,
      user: { id: user.id, name: user.name, email: user.email, role: user.role.name, permissions: user.role.permissions },
    };
  }
}

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  @Post('login')
  login(@ZodBody(LoginSchema) body: z.infer<typeof LoginSchema>) {
    return this.auth.login(body.email, body.password);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  @Get('permissions')
  permissions() {
    return { all: allPermissionKeys(), special: SPECIAL_PERMISSIONS };
  }
}

@Module({
  imports: [
    JwtModule.registerAsync({
      global: true,
      useFactory: () => {
        const secret = process.env.JWT_SECRET;
        if (!secret || secret.length < 16) throw new Error('JWT_SECRET must be set (at least 16 characters)');
        return { secret, signOptions: { expiresIn: (process.env.JWT_EXPIRES_IN ?? '12h') as any } };
      },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, { provide: APP_GUARD, useClass: AuthGuard }],
  exports: [AuthService],
})
export class AuthModule {}

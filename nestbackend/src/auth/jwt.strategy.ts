import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../prisma/prisma.service';
import { activeSessionWhere } from './active-session';
import { resolveJwtKeyring, resolveSecretForToken } from './jwt-keyring';

export interface JwtPayload {
  sub: string;
  email: string;
  role: string;
  /** The refresh token family, so that ending a session also ends this token. */
  sid: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy) {
  constructor(
    configService: ConfigService,
    private readonly prisma: PrismaService,
  ) {
    const keyring = resolveJwtKeyring(
      configService.get<string>('JWT_KEYS'),
      configService.get<string>('JWT_SECRET'),
    );

    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKeyProvider: (
        _req: unknown,
        rawJwtToken: string,
        done: (err: Error | null, secretOrKey?: string) => void,
      ) => {
        done(null, resolveSecretForToken(rawJwtToken, keyring));
      },
    });
  }

  async validate(payload: JwtPayload) {
    if (!payload.sid) throw new UnauthorizedException('Session has ended');
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        role: true,
        isBanned: true,
        storeId: true,
        branchId: true,
        // Filter inside the relation aggregate to check revocation in the user query.
        _count: {
          select: { refreshTokens: { where: activeSessionWhere(payload.sid) } },
        },
      },
    });

    if (!user || user.isBanned) {
      throw new UnauthorizedException(
        user?.isBanned ? 'Your account is banned' : 'User no longer exists',
      );
    }
    if (!user._count.refreshTokens) {
      throw new UnauthorizedException('Session has ended');
    }

    return {
      userId: user.id,
      email: user.email,
      role: user.role,
      storeId: user.storeId,
      branchId: user.branchId,
      sessionId: payload.sid,
    };
  }
}

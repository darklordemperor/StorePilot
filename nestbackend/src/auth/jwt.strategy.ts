import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { PrismaService } from '../prisma/prisma.service';
import { resolveJwtKeyring, resolveSecretForToken } from './jwt-keyring';

export interface JwtPayload {
  sub: string;
  email: string;
  role: string;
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
    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      select: {
        id: true,
        email: true,
        role: true,
        isBanned: true,
        storeId: true,
        branchId: true,
      },
    });

    if (!user || user.isBanned) {
      throw new UnauthorizedException(
        user?.isBanned ? 'Your account is banned' : 'User no longer exists',
      );
    }

    return {
      userId: user.id,
      email: user.email,
      role: user.role,
      storeId: user.storeId,
      branchId: user.branchId,
    };
  }
}

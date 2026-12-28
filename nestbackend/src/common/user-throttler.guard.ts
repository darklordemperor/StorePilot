import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { ThrottlerGuard } from '@nestjs/throttler';
import type { Request } from 'express';
import type { JwtPayload } from '../auth/jwt.strategy';
import { resolveJwtKeyring, resolveSecretForToken } from '../auth/jwt-keyring';

export function requestLimit(value: string | undefined, fallback: number) {
  const limit = Number(value);
  return Number.isSafeInteger(limit) && limit > 0 ? limit : fallback;
}

/**
 * Counts requests per signed-in user, and per address for everyone else. The
 * devices of a shop, and all visitors behind a proxy, can share one address.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  @Inject() private readonly jwtService: JwtService;
  @Inject() private readonly configService: ConfigService;

  protected async getTracker(req: Request) {
    const token = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    if (token) {
      const keyring = resolveJwtKeyring(
        this.configService.get<string>('JWT_KEYS'),
        this.configService.get<string>('JWT_SECRET'),
      );
      // Without this check, made-up tokens would each get a new limit.
      const claims = await this.jwtService
        .verifyAsync<JwtPayload>(token, {
          secret: resolveSecretForToken(token, keyring),
        })
        .catch(() => null);
      if (claims?.sub) return `user:${claims.sub}`;
    }
    return super.getTracker(req);
  }
}

/**
 * How many proxies stand in front of the API. Their X-Forwarded-For header then
 * names the visitor. Zero ignores the header, because anyone can send it.
 */
export function trustedProxyHops() {
  const hops = Number(process.env.TRUST_PROXY_HOPS);
  return Number.isInteger(hops) && hops > 0 ? hops : 0;
}

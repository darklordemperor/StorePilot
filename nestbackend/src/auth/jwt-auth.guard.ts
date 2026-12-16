import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthGuard } from '@nestjs/passport';
import { API_KEY_SCOPES_KEY } from '../api-keys/api-key-scopes.decorator';
import { ApiKeysService } from '../api-keys/api-keys.service';
import { Role } from '../generated/prisma/enums';
import type { CurrentUser } from './current-user.decorator';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(
    @Optional() private readonly reflector?: Reflector,
    @Optional() private readonly apiKeysService?: ApiKeysService,
  ) {
    super();
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{
      headers?: Record<string, string | string[] | undefined>;
      user?: CurrentUser;
    }>();
    const rawHeader = request?.headers?.['x-api-key'];
    const apiKey = Array.isArray(rawHeader) ? rawHeader[0] : rawHeader;

    if (apiKey && !request.headers?.authorization) {
      return this.activateWithApiKey(context, request, apiKey);
    }

    return (await super.canActivate(context)) as boolean;
  }

  private async activateWithApiKey(
    context: ExecutionContext,
    request: { user?: CurrentUser },
    rawKey: string,
  ): Promise<boolean> {
    const requiredScopes =
      this.reflector?.getAllAndOverride<string[]>(API_KEY_SCOPES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];

    if (!requiredScopes.length) {
      throw new ForbiddenException(
        'API key authentication is not enabled for this endpoint',
      );
    }

    if (!this.apiKeysService) {
      throw new UnauthorizedException('API key service unavailable');
    }

    const verified = await this.apiKeysService.verifyKey(rawKey);
    if (!verified) {
      throw new UnauthorizedException('Invalid, expired, or revoked API key');
    }

    const hasAllScopes = requiredScopes.every(
      (scope) =>
        verified.scopes.includes('*') || verified.scopes.includes(scope),
    );
    if (!hasAllScopes) {
      throw new ForbiddenException(
        `API key missing required scope(s): ${requiredScopes.join(', ')}`,
      );
    }

    request.user = {
      userId: `apikey:${verified.id}`,
      email: `apikey:${verified.id}@storepilot.local`,
      role: Role.STAFF,
      storeId: verified.storeId,
      branchId: null,
    };
    return true;
  }
}

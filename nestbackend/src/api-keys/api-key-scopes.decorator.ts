import { SetMetadata } from '@nestjs/common';

export const API_KEY_SCOPES_KEY = 'api_key_scopes';

export const RequireApiKeyScopes = (...scopes: string[]) =>
  SetMetadata(API_KEY_SCOPES_KEY, scopes);

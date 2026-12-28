import type { CurrentUser } from '../auth/current-user.decorator';

// Drop whole untrusted collections even when the HTTP serializer is replaced.
export const httpRedaction = {
  paths: [
    'req.headers',
    'req.body',
    'req.query',
    'req.params',
    'req.url',
    'req.originalUrl',
    'res.headers',
    'err.message',
    'err.stack',
  ],
  censor: '[REDACTED]',
};

export function securityEvent(
  method: string,
  route: string,
  status: number,
  user?: CurrentUser,
  roleRequested = false,
) {
  const path = route.replace(/^\/api\//, '/');
  const actions: Record<string, string> = {
    'POST /api-keys/:id/rotate': 'api_key_rotation',
    'DELETE /auth/sessions/:id': 'session_revocation',
    'POST /auth/logout-all': 'all_sessions_revocation',
    'POST /auth/logout': 'logout',
  };
  const action =
    method === 'PATCH' && path === '/users/:id' && roleRequested
      ? 'role_update_request'
      : (actions[method + ' ' + path] ??
        ([401, 403].includes(status) ? 'access_denied' : undefined));
  if (!action) return undefined;
  return {
    action,
    actorId: user?.userId ?? null,
    storeId: user?.storeId ?? null,
    outcome: status >= 200 && status < 300 ? 'success' : 'failure',
    timestamp: new Date().toISOString(),
  };
}

import { Counter, Registry } from 'prom-client';

// No per-account, token, request or family labels.
export const sessionRegistry = new Registry();
export const reuseRejected = new Counter({
  name: 'storepilot_auth_reuse_rejected_total',
  help: 'Revoked refresh credentials refused outside overlap',
  registers: [sessionRegistry],
});
export const rowsPruned = new Counter({
  name: 'storepilot_auth_cleanup_rows_total',
  help: 'History rows deleted by completed statements',
  labelNames: ['kind'],
  registers: [sessionRegistry],
});

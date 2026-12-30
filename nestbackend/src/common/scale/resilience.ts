import {
  ServiceUnavailableException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request, Response } from 'express';

export class Circuit {
  private failed = 0;
  private opened = 0;
  private probing = false;
  private active = 0;
  rejected = 0;
  constructor(
    private readonly limit = 4,
    private readonly cooldown = 5000,
  ) {}
  state() {
    return this.probing ? 'half-open' : this.opened ? 'open' : 'closed';
  }
  async run<T>(perform: () => Promise<T>, bad?: (value: T) => boolean) {
    if (this.probing || this.opened > Date.now() || this.active >= this.limit) {
      this.rejected++;
      throw new ServiceUnavailableException('Dependency unavailable');
    }
    const probe = !!this.opened;
    this.probing = probe;
    this.active++;
    let ok = false;
    try {
      const value = await perform();
      ok = !bad?.(value);
      return value;
    } finally {
      this.active--;
      if (probe) this.probing = false;
      if (probe || !this.opened) {
        if (ok) {
          this.opened = 0;
          this.failed = 0;
        } else if (++this.failed >= 3) this.opened = Date.now() + this.cooldown;
      }
    }
  }
}

const webhooks = new Map<string, Circuit>();
const overflow = new Circuit();
export const smtpCircuit = new Circuit(2);
export const metricsCircuit = new Circuit(1);
export function webhookCircuit(url: string) {
  const key = new URL(url).origin;
  let circuit = webhooks.get(key);
  if (!circuit) {
    if (webhooks.size >= 256) return overflow;
    circuit = new Circuit(2);
    webhooks.set(key, circuit);
  }
  return circuit;
}
export function circuitMetrics() {
  const all = [...webhooks.values(), smtpCircuit, metricsCircuit, overflow];
  return {
    open: all.filter((c) => c.state() === 'open').length,
    half_open: all.filter((c) => c.state() === 'half-open').length,
    rejected: all.reduce((n, c) => n + c.rejected, 0),
  };
}

export class RequestBudget implements CanActivate {
  private reports = 0;
  private writes = 0;
  constructor(
    private readonly slots: number,
    private readonly max = slots * 8,
  ) {}
  canActivate(ctx: ExecutionContext) {
    const http = ctx.switchToHttp(),
      req = http.getRequest<Request>(),
      res = http.getResponse<Response>();
    if (/^\/api\/(health|events|metrics)(\/|$)/.test(req.path)) return true;
    const report =
      /^\/api\/(statistics|crm|analytics|finance)\//.test(req.path) &&
      req.method === 'GET';
    if (process.env.DB_POOL_ROLE === 'reporting' && !report)
      throw new ServiceUnavailableException('Reporting routes only');
    const lane = report ? 'reports' : 'writes';
    if (
      this[lane] >=
      (report ? Math.max(1, Math.floor(this.slots / 3)) : this.max)
    )
      throw new ServiceUnavailableException('Request capacity reached');
    this[lane]++;
    let done = false;
    const release = () => {
      if (!done) {
        done = true;
        this[lane]--;
      }
    };
    res.once('finish', release);
    res.once('close', release);
    return true;
  }
}

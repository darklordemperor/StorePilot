import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import {
  ROOT_CONTEXT,
  SpanKind,
  SpanStatusCode,
  trace,
  type Span,
} from '@opentelemetry/api';
import {
  BasicTracerProvider,
  BatchSpanProcessor,
  TraceIdRatioBasedSampler,
} from '@opentelemetry/sdk-trace-base';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-http';
import type { Request } from 'express';

const active = new AsyncLocalStorage<Span>();
let provider: BasicTracerProvider | undefined;

export function startTracing() {
  const url = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT?.trim();
  if (!url || provider) return;
  const ratio = Number(process.env.TRACE_SAMPLE_RATIO ?? '0.1');
  if (!Number.isFinite(ratio) || ratio < 0 || ratio > 1)
    throw new Error('TRACE_SAMPLE_RATIO must be between 0 and 1');
  provider = new BasicTracerProvider({
    resource: resourceFromAttributes({ 'service.name': 'storepilot-api' }),
    sampler: new TraceIdRatioBasedSampler(ratio),
    spanProcessors: [
      new BatchSpanProcessor(
        new OTLPTraceExporter({ url, timeoutMillis: 3000 }),
        { scheduledDelayMillis: 1000, maxQueueSize: 2048 },
      ),
    ],
  });
}

export async function stopTracing() {
  const previous = provider;
  provider = undefined;
  await previous?.shutdown();
}

export function requestId(input: unknown) {
  return typeof input === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(input)
    ? input
    : randomUUID();
}

export function routeName(req: Request): string {
  const path = (req.route as { path?: unknown } | undefined)?.path;
  return typeof path === 'string' && !path.includes('*') && !path.includes('?')
    ? path
    : 'unmatched';
}

export function remoteParent(value?: string) {
  const match = /^00-([a-f0-9]{32})-([a-f0-9]{16})-([a-f0-9]{2})$/.exec(
    value ?? '',
  );
  if (!match || /^0+$/.test(match[1]) || /^0+$/.test(match[2]))
    return ROOT_CONTEXT;
  return trace.setSpanContext(ROOT_CONTEXT, {
    traceId: match[1],
    spanId: match[2],
    isRemote: true,
    traceFlags: parseInt(match[3], 16) & 1,
  });
}

export function serverSpan(method: string, parent?: string) {
  return provider
    ?.getTracer('storepilot')
    .startSpan(
      method,
      { kind: SpanKind.SERVER, attributes: { 'http.request.method': method } },
      remoteParent(parent),
    );
}

export function withRequest(span: Span | undefined, next: () => void) {
  if (span) active.run(span, next);
  else next();
}

export async function dependency<T>(
  system: 'postgresql' | 'redis',
  operation: string,
  run: () => Promise<T>,
): Promise<T> {
  const parent = active.getStore();
  if (!provider || !parent?.isRecording()) return run();
  const span = provider.getTracer('storepilot').startSpan(
    system + ' ' + operation,
    {
      kind: SpanKind.CLIENT,
      attributes: { 'db.system.name': system, 'db.operation.name': operation },
    },
    trace.setSpan(ROOT_CONTEXT, parent),
  );
  try {
    return await run();
  } catch (error) {
    span.setStatus({ code: SpanStatusCode.ERROR });
    throw error;
  } finally {
    span.end();
  }
}

import { brotliCompressSync, gzipSync } from 'node:zlib';
import type { NextFunction, Request, Response } from 'express';

const MIN_COMPRESS_BYTES = 1024;
const COMPRESSIBLE_CONTENT_TYPE =
  /^(application\/json|text\/(plain|html|css|csv|javascript)|application\/javascript)/i;

/**
 * Lightweight response compression middleware (brotli/gzip) that skips
 * Server-Sent Events streams and binary media responses to minimize
 * API bandwidth without extra dependencies.
 */
export function responseCompressionMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (req.path.includes('/events/stream')) {
    next();
    return;
  }

  const acceptEncoding = String(req.headers['accept-encoding'] ?? '');
  const encoding = acceptEncoding.includes('br')
    ? 'br'
    : acceptEncoding.includes('gzip')
      ? 'gzip'
      : null;

  if (!encoding) {
    next();
    return;
  }

  const originalSend = res.send.bind(res) as (body?: unknown) => Response;
  res.send = ((body?: unknown): Response => {
    if (res.headersSent || body === undefined || body === null) {
      return originalSend(body);
    }

    const contentType = String(res.getHeader('Content-Type') ?? '');
    if (
      res.getHeader('Content-Encoding') ||
      contentType.includes('text/event-stream') ||
      (contentType && !COMPRESSIBLE_CONTENT_TYPE.test(contentType))
    ) {
      return originalSend(body);
    }

    const buffer = Buffer.isBuffer(body)
      ? body
      : typeof body === 'string'
        ? Buffer.from(body)
        : null;

    if (!buffer || buffer.length < MIN_COMPRESS_BYTES) {
      return originalSend(body);
    }

    const compressed =
      encoding === 'br' ? brotliCompressSync(buffer) : gzipSync(buffer);
    res.setHeader('Content-Encoding', encoding);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', String(compressed.length));
    return originalSend(compressed);
  }) as Response['send'];

  next();
}

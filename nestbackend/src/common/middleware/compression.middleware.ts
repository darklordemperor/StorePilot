import { countBody } from '../../metrics/payload';
import { constants } from 'node:zlib';
import compression from 'compression';
import type { NextFunction, Request, Response } from 'express';

const compress = compression({
  threshold: 1024,
  brotli: { params: { [constants.BROTLI_PARAM_QUALITY]: 5 } },
  filter(req, res) {
    const type = String(res.getHeader('Content-Type') ?? '');
    return !/^text\/event-stream/i.test(type) && compression.filter(req, res);
  },
});

export function responseCompressionMiddleware(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  if (req.path.includes('/events/stream')) return next();
  if (req.method === 'HEAD' || req.path === '/api/metrics')
    return compress(req, res, next);
  countBody(res, 'wire');
  compress(req, res, () => {
    countBody(res, 'raw');
    next();
  });
}

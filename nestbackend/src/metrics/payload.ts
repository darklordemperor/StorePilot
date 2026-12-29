import type { Response } from 'express';

const sizes = new WeakMap<Response, { raw: number; wire: number }>();

// Count body chunks on either side of compression without buffering or changing backpressure.
export function countBody(res: Response, side: 'raw' | 'wire') {
  const bytes = sizes.get(res) ?? { raw: 0, wire: 0 };
  sizes.set(res, bytes);
  const count = (chunk: unknown, encoding: unknown) => {
    if (typeof chunk === 'string')
      bytes[side] += Buffer.byteLength(
        chunk,
        typeof encoding === 'string' ? (encoding as BufferEncoding) : 'utf8',
      );
    else if (chunk instanceof Uint8Array) bytes[side] += chunk.byteLength;
  };
  const write = res.write.bind(res) as Response['write'];
  const end = res.end.bind(res) as Response['end'];
  res.write = function (...args: Parameters<Response['write']>) {
    count(args[0], args[1]);
    return write(...args);
  } as Response['write'];
  res.end = function (...args: Parameters<Response['end']>) {
    count(args[0], args[1]);
    return end(...args);
  } as Response['end'];
}
export function bodySize(res: Response) {
  return sizes.get(res);
}

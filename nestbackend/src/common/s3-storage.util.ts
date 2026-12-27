import { createHash, createHmac } from 'node:crypto';

export interface S3SigV4Config {
  endpoint: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  publicBaseUrl: string;
}

function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex');
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

export function buildS3SigV4Headers(options: {
  method: 'PUT' | 'GET' | 'DELETE';
  url: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  payload: Buffer;
  contentType: string;
  now?: Date;
}): Record<string, string> {
  const parsed = new URL(options.url);
  const now = options.now ?? new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(options.payload);
  const host = parsed.host;

  const canonicalHeaders =
    `content-type:${options.contentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    options.method,
    parsed.pathname,
    parsed.searchParams.toString(),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/${options.region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmacSha256(`AWS4${options.secretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, options.region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning)
    .update(stringToSign)
    .digest('hex');

  return {
    'Content-Type': options.contentType,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
    Authorization: `AWS4-HMAC-SHA256 Credential=${options.accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
  };
}

function sendObjectRequest(
  config: S3SigV4Config,
  method: 'PUT' | 'DELETE',
  key: string,
  payload: Buffer,
  contentType: string,
): Promise<Response> {
  const endpoint = config.endpoint.replace(/\/+$/, '');
  const objectUrl = `${endpoint}/${config.bucket}/${key}`;
  const headers = buildS3SigV4Headers({
    method,
    url: objectUrl,
    region: config.region,
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    payload,
    contentType,
  });
  if (
    method === 'PUT' &&
    /-[a-f0-9-]{36}-(thumb|card|detail|avatar)\.webp$/.test(key)
  ) {
    headers['Cache-Control'] = 'public, max-age=31536000, immutable';
  }
  return fetch(objectUrl, {
    method,
    headers,
    body: method === 'PUT' ? new Uint8Array(payload) : undefined,
    signal: AbortSignal.timeout(method === 'PUT' ? 10_000 : 3_000),
  });
}

/** S3 answers 204 whether or not the object exists. */
export async function deleteObjectFromS3(
  config: S3SigV4Config,
  key: string,
): Promise<void> {
  const response = await sendObjectRequest(
    config,
    'DELETE',
    key,
    Buffer.alloc(0),
    'application/octet-stream',
  );
  if (!response.ok && response.status !== 404) {
    throw new Error(`S3/R2 delete failed with HTTP ${response.status}`);
  }
}

export async function uploadObjectToS3(
  config: S3SigV4Config,
  key: string,
  buffer: Buffer,
  contentType: string,
): Promise<string> {
  const response = await sendObjectRequest(
    config,
    'PUT',
    key,
    buffer,
    contentType,
  );
  if (!response.ok) {
    throw new Error(`S3/R2 upload failed with HTTP ${response.status}`);
  }
  return `${config.publicBaseUrl.replace(/\/+$/, '')}/${key}`;
}

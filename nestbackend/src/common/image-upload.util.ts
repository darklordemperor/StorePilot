import {
  createReadStream,
  existsSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  BadRequestException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';
import { type S3SigV4Config, uploadObjectToS3 } from './s3-storage.util';

const SAFE_FILENAME = /^[a-zA-Z0-9_-]+\.(png|jpg|webp)$/;
const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

export interface MediaStorageAdapter {
  save(options: {
    subdir: string;
    filename: string;
    buffer: Buffer;
    contentType: string;
    publicPrefix: string;
  }): Promise<string>;
}

class LocalDiskMediaStorage implements MediaStorageAdapter {
  // eslint-disable-next-line @typescript-eslint/require-await -- matches the remote adapter
  async save(options: {
    subdir: string;
    filename: string;
    buffer: Buffer;
    publicPrefix: string;
  }): Promise<string> {
    const uploadDir = resolveUploadSubdir(options.subdir);
    mkdirSync(uploadDir, { recursive: true });
    writeFileSync(join(uploadDir, options.filename), options.buffer);
    return `${options.publicPrefix}/${options.filename}`;
  }
}

class S3MediaStorage implements MediaStorageAdapter {
  private readonly logger = new Logger(S3MediaStorage.name);

  constructor(private readonly config: S3SigV4Config) {}

  async save(options: {
    subdir: string;
    filename: string;
    buffer: Buffer;
    contentType: string;
    publicPrefix: string;
  }): Promise<string> {
    const key = `${options.subdir}/${options.filename}`;
    if (this.config.endpoint && this.config.bucket && this.config.accessKeyId) {
      try {
        await uploadObjectToS3(
          this.config,
          key,
          options.buffer,
          options.contentType,
        );
      } catch (err) {
        this.logger.error(
          `S3/R2 upload error for ${key}: ${err instanceof Error ? err.message : String(err)}`,
        );
        // The returned URL points at the bucket, so saving it would break the image.
        throw new ServiceUnavailableException({
          code: 'IMAGE_UPLOAD_FAILED',
          message: 'The image could not be stored. Try again.',
        });
      }
    }
    if (process.env.S3_LOCAL_FALLBACK !== 'false') {
      const uploadDir = resolveUploadSubdir(options.subdir);
      mkdirSync(uploadDir, { recursive: true });
      writeFileSync(join(uploadDir, options.filename), options.buffer);
    }
    const trimmedBase = this.config.publicBaseUrl.replace(/\/+$/, '');
    return `${trimmedBase}/${key}`;
  }
}

export function resolveMediaStorage(): MediaStorageAdapter {
  if (
    process.env.MEDIA_STORAGE_DRIVER === 's3' &&
    process.env.S3_PUBLIC_BASE_URL
  ) {
    return new S3MediaStorage({
      endpoint: process.env.S3_ENDPOINT || '',
      region: process.env.S3_REGION || 'auto',
      bucket: process.env.S3_BUCKET || '',
      accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
      secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
      publicBaseUrl: process.env.S3_PUBLIC_BASE_URL,
    });
  }
  return new LocalDiskMediaStorage();
}

export function resolveUploadSubdir(subdir: string): string {
  return join(
    process.env.PRODUCT_UPLOAD_DIR || join(process.cwd(), 'uploads'),
    subdir,
  );
}

export async function validateAndStoreImage(options: {
  id: string;
  dataUrl: string;
  subdir: string;
  publicPrefix: string;
  label: string;
}): Promise<string> {
  const { id, dataUrl, subdir, publicPrefix, label } = options;
  const trimmed = dataUrl.trim();
  const isHttps = /^https:\/\/[^\s]+$/i.test(trimmed) && trimmed.length <= 2048;
  const dataMatch =
    /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(trimmed);

  if (!isHttps && !dataMatch) {
    throw new BadRequestException(
      `${label} must be an https:// URL or base64 PNG/JPEG/WebP data URL`,
    );
  }

  if (!dataMatch) {
    return trimmed;
  }

  const approxBytes = Math.floor((dataMatch[2].length * 3) / 4);
  if (approxBytes > MAX_IMAGE_BYTES) {
    throw new BadRequestException(`${label} must not exceed 2 MB`);
  }

  const buffer = Buffer.from(dataMatch[2], 'base64');
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new BadRequestException(`${label} must not exceed 2 MB`);
  }

  const ext = dataMatch[1] === 'jpeg' ? 'jpg' : dataMatch[1];
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '');
  const filename = `${safeId}-${Date.now()}.${ext}`;
  const storage = resolveMediaStorage();
  return storage.save({
    subdir,
    filename,
    buffer,
    contentType: CONTENT_TYPES[ext],
    publicPrefix,
  });
}

export function serveUploadedImage(options: {
  filename: string;
  subdir: string;
  notFoundMessage: string;
  res: Response;
}): StreamableFile {
  const { filename, subdir, notFoundMessage, res } = options;
  const match = SAFE_FILENAME.exec(filename);
  if (!match) {
    throw new NotFoundException(notFoundMessage);
  }

  const filePath = join(resolveUploadSubdir(subdir), filename);
  if (!existsSync(filePath)) {
    throw new NotFoundException(notFoundMessage);
  }

  res.setHeader('Content-Type', CONTENT_TYPES[match[1]]);
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  return new StreamableFile(createReadStream(filePath));
}

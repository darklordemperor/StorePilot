import {
  createReadStream,
  existsSync,
  mkdirSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  BadRequestException,
  NotFoundException,
  StreamableFile,
} from '@nestjs/common';
import type { Response } from 'express';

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
  }): string;
}

class LocalDiskMediaStorage implements MediaStorageAdapter {
  save(options: {
    subdir: string;
    filename: string;
    buffer: Buffer;
    publicPrefix: string;
  }): string {
    const uploadDir = resolveUploadSubdir(options.subdir);
    mkdirSync(uploadDir, { recursive: true });
    writeFileSync(join(uploadDir, options.filename), options.buffer);
    return `${options.publicPrefix}/${options.filename}`;
  }
}

class ExternalPublicMediaStorage implements MediaStorageAdapter {
  constructor(private readonly publicBaseUrl: string) {}

  save(options: {
    subdir: string;
    filename: string;
    buffer: Buffer;
    publicPrefix: string;
  }): string {
    // Also persist locally when running in hybrid/staging mode; production S3/MinIO
    // workers can sync or replace this adapter via MEDIA_STORAGE_DRIVER=s3.
    const uploadDir = resolveUploadSubdir(options.subdir);
    mkdirSync(uploadDir, { recursive: true });
    writeFileSync(join(uploadDir, options.filename), options.buffer);
    const trimmedBase = this.publicBaseUrl.replace(/\/+$/, '');
    return `${trimmedBase}/${options.subdir}/${options.filename}`;
  }
}

export function resolveMediaStorage(): MediaStorageAdapter {
  if (
    process.env.MEDIA_STORAGE_DRIVER === 's3' &&
    process.env.S3_PUBLIC_BASE_URL
  ) {
    return new ExternalPublicMediaStorage(process.env.S3_PUBLIC_BASE_URL);
  }
  return new LocalDiskMediaStorage();
}

export function resolveUploadSubdir(subdir: string): string {
  return join(
    process.env.PRODUCT_UPLOAD_DIR || join(process.cwd(), 'uploads'),
    subdir,
  );
}

export function validateAndStoreImage(options: {
  id: string;
  dataUrl: string;
  subdir: string;
  publicPrefix: string;
  label: string;
}): string {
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

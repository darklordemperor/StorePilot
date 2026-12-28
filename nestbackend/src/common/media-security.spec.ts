import { mkdtempSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { ProductsService } from '../products/products.service';
import type { PrismaService } from '../prisma/prisma.service';
import { validateAndStoreImage } from './image-upload.util';
jest.mock('../prisma/prisma.service', () => ({ PrismaService: class {} }));

describe('media persistence boundary', () => {
  const previous = process.env;
  let dir: string;
  let png: string;
  beforeAll(async () => {
    const bytes = await sharp({
      create: { width: 3, height: 3, channels: 3, background: 'red' },
    })
      .png()
      .toBuffer();
    png = 'data:image/png;base64,' + bytes.toString('base64');
  });
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'pilot-image-'));
    process.env = {
      ...previous,
      MEDIA_STORAGE_DRIVER: 'local',
      PRODUCT_UPLOAD_DIR: dir,
    };
  });
  afterEach(() => {
    jest.restoreAllMocks();
    process.env = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  const avatar = (dataUrl: string) =>
    validateAndStoreImage({
      id: 'u',
      subdir: 'avatars',
      publicPrefix: '/api/auth/avatars',
      label: 'Avatar',
      dataUrl,
    });
  it('checks declared type, decoded bytes, pixels and readability before storage', async () => {
    const tooLarge = await sharp({
      create: { width: 5000, height: 4801, channels: 3, background: 'blue' },
    })
      .png()
      .toBuffer();
    for (const data of [
      png.replace('png', 'jpeg'),
      'data:image/png;base64,QQ==',
      'data:image/png;base64,' + 'A'.repeat(2800000),
      'data:image/png;base64,' + tooLarge.toString('base64'),
    ]) {
      await expect(avatar(data)).rejects.toThrow();
      expect(readdirSync(dir)).toHaveLength(0);
    }
    expect(await avatar(png)).toMatch(
      /^\/api\/auth\/avatars\/u-[a-f0-9-]{36}-avatar\.webp$/,
    );
  });
  it('keeps the old variants and removes new files when the DB rejects a replacement', async () => {
    const update = jest
      .fn()
      .mockImplementationOnce(({ data }: { data: { imageUrl: string } }) =>
        Promise.resolve(data),
      )
      .mockRejectedValueOnce(new Error('rollback'));
    const product = {
      findUnique: jest.fn().mockResolvedValueOnce({ storeId: 's' }),
      count: jest.fn().mockResolvedValue(0),
      update,
    };
    const service = new ProductsService({
      product,
    } as unknown as PrismaService);
    const old = await service.uploadImage('p', png);
    product.findUnique.mockResolvedValue(old);
    const folder = join(dir, 'products');
    const before = readdirSync(folder);
    expect(before).toHaveLength(3);
    await expect(service.uploadImage('p', png)).rejects.toThrow('rollback');
    expect(readdirSync(folder)).toEqual(before);
  });
  it('never writes to S3 or disk for invalid content or another tenant', async () => {
    Object.assign(process.env, {
      MEDIA_STORAGE_DRIVER: 's3',
      S3_ENDPOINT: 'https://s3.test',
      S3_PUBLIC_BASE_URL: 'https://cdn.test',
      S3_BUCKET: 'test',
      S3_ACCESS_KEY_ID: 'fixture',
      S3_SECRET_ACCESS_KEY: 'fixture',
    });
    const network = jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('no network'));
    const product = {
      findUnique: jest.fn().mockResolvedValue({ storeId: 'other' }),
    };
    const service = new ProductsService({
      product,
    } as unknown as PrismaService);
    await expect(
      service.uploadImage('p', png, {
        role: 'MANAGER',
        userId: 'a',
        storeId: 'mine',
        email: 'a@example.test',
      }),
    ).rejects.toThrow('access');
    await expect(avatar(png.replace('png', 'jpeg'))).rejects.toThrow();
    expect(network).not.toHaveBeenCalled();
    expect(existsSync(join(dir, 'avatars'))).toBe(false);
    expect(readdirSync(dir)).toEqual([]);
  });
});

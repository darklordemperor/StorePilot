import { createReadStream, existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  Controller,
  Get,
  Header,
  NotFoundException,
  Param,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';

const SAFE_FILENAME = /^[a-zA-Z0-9_-]+\.(png|jpg|webp)$/;

const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  webp: 'image/webp',
};

export function resolveProductUploadDir(): string {
  return join(
    process.env.PRODUCT_UPLOAD_DIR || join(process.cwd(), 'uploads'),
    'products',
  );
}

@ApiTags('products')
@Controller('products/images')
export class ProductImagesController {
  @Get(':filename')
  @Header('Cache-Control', 'public, max-age=86400')
  @ApiOperation({ summary: 'Serve a stored product image file' })
  serveImage(
    @Param('filename') filename: string,
    @Res({ passthrough: true }) res: Response,
  ): StreamableFile {
    const match = SAFE_FILENAME.exec(filename);
    if (!match) {
      throw new NotFoundException('Product image not found');
    }
    const filePath = join(resolveProductUploadDir(), filename);
    if (!existsSync(filePath)) {
      throw new NotFoundException('Product image not found');
    }
    res.setHeader('Content-Type', CONTENT_TYPES[match[1]]);
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return new StreamableFile(createReadStream(filePath));
  }
}

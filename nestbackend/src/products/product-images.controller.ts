import {
  Controller,
  Get,
  Header,
  Param,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { serveUploadedImage } from '../common/image-upload.util';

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
    return serveUploadedImage({
      filename,
      subdir: 'products',
      notFoundMessage: 'Product image not found',
      res,
    });
  }
}

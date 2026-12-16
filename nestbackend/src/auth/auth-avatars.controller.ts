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

@ApiTags('auth')
@Controller('auth/avatars')
export class AuthAvatarsController {
  @Get(':filename')
  @Header('Cache-Control', 'public, max-age=86400')
  @ApiOperation({ summary: 'Serve a stored user profile avatar image' })
  serveAvatar(
    @Param('filename') filename: string,
    @Res({ passthrough: true }) res: Response,
  ): StreamableFile {
    return serveUploadedImage({
      filename,
      subdir: 'avatars',
      notFoundMessage: 'Profile image not found',
      res,
    });
  }
}

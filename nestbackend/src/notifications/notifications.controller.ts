import { Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type CurrentUser as CurrentUserType,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { resolveTenantStoreId } from '../common/tenant-scope';
import { Role } from '../generated/prisma/enums';
import { NotificationsService } from './notifications.service';

@ApiTags('notifications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.OWNER)
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @Get('daily-digest')
  previewDigest(
    @Query('storeId') storeId: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.notificationsService.buildDailyDigest(
      resolveTenantStoreId(user, storeId),
    );
  }

  @Post('daily-digest/send')
  sendDigest(
    @Query('storeId') storeId: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.notificationsService.sendDailyDigest(
      resolveTenantStoreId(user, storeId),
    );
  }
}

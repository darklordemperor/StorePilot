import {
  Body,
  Controller,
  Get,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  CurrentUser,
  type CurrentUser as CurrentUserType,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import {
  assertStoreAccess,
  resolveTenantStoreId,
} from '../common/tenant-scope';
import { Role } from '../generated/prisma/enums';
import { UpdateDailyDigestConfigDto } from './dto/update-daily-digest-config.dto';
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

  @Throttle({ default: { ttl: 60_000, limit: 5 } })
  @Post('daily-digest/send')
  sendDigest(
    @Query('storeId') storeId: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.notificationsService.sendDailyDigest(
      resolveTenantStoreId(user, storeId),
    );
  }

  @Get('daily-digest/config')
  @ApiOperation({
    summary: 'Get persisted daily digest schedule configuration',
  })
  getConfig(
    @Query('storeId') storeId: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.notificationsService.getDigestConfig(
      resolveTenantStoreId(user, storeId),
    );
  }

  @Patch('daily-digest/config')
  @ApiOperation({
    summary: 'Update daily digest schedule configuration for a store',
  })
  updateConfig(
    @Body() dto: UpdateDailyDigestConfigDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    assertStoreAccess(user, dto.storeId);
    return this.notificationsService.updateDigestConfig(dto);
  }

  @Get('daily-digest/logs')
  @ApiOperation({ summary: 'List recent daily digest delivery logs' })
  listLogs(
    @Query('storeId') storeId: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.notificationsService.listDigestLogs(
      resolveTenantStoreId(user, storeId),
    );
  }
}

import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type CurrentUser as CurrentUserType,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { Role } from '../generated/prisma/enums';
import { CreateWebhookDto, UpdateWebhookDto } from './dto/webhook.dto';
import { WebhooksService } from './webhooks.service';

@ApiTags('webhooks')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.OWNER)
@Controller('webhooks')
export class WebhooksController {
  constructor(private readonly webhooksService: WebhooksService) {}

  @Get()
  findAll(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.webhooksService.findAll(query, user);
  }

  @Post()
  create(@Body() dto: CreateWebhookDto, @CurrentUser() user: CurrentUserType) {
    return this.webhooksService.create(dto, user);
  }

  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWebhookDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.webhooksService.update(id, dto, user);
  }

  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.webhooksService.remove(id, user);
  }

  @Get(':id/deliveries')
  deliveries(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.webhooksService.deliveries(id, user);
  }

  @Post('deliveries/:deliveryId/retry')
  retryDelivery(
    @Param('deliveryId', ParseUUIDPipe) deliveryId: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.webhooksService.retryDelivery(deliveryId, user);
  }
}

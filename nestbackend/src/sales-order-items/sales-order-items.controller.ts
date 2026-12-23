import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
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
import { Role } from '../generated/prisma/enums';
import { CreateSalesOrderItemRecordDto } from './dto/create-sales-order-item-record.dto';
import { UpdateSalesOrderItemDto } from './dto/update-sales-order-item.dto';
import { SalesOrderItemsService } from './sales-order-items.service';
import {
  StoreRecordBody,
  StoreRecordGuard,
  StoreRecordId,
} from '../common/store-record.guard';
import { resolveTenantStoreId } from '../common/tenant-scope';

@ApiTags('sales-order-items')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, StoreRecordGuard)
@StoreRecordId('salesOrderItem')
@Controller('sales-order-items')
export class SalesOrderItemsController {
  constructor(
    private readonly salesOrderItemsService: SalesOrderItemsService,
  ) {}

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @StoreRecordBody({ salesOrderId: 'salesOrder' })
  @Post()
  create(
    @Body() dto: CreateSalesOrderItemRecordDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.salesOrderItemsService.create(dto, user.userId);
  }

  @Get()
  findAll(@CurrentUser() user: CurrentUserType) {
    return this.salesOrderItemsService.findAll(resolveTenantStoreId(user));
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.salesOrderItemsService.findOne(id);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSalesOrderItemDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.salesOrderItemsService.update(id, dto, user.userId);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER)
  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.salesOrderItemsService.remove(id, user.userId);
  }
}

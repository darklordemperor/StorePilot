import { Idempotent } from '../common/mutation-context';
import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type CurrentUser as CurrentUserType,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { resolveTenantStoreId } from '../common/tenant-scope';
import { Role } from '../generated/prisma/enums';
import { CreateStockTransferDto } from './dto/create-stock-transfer.dto';
import { StockTransfersService } from './stock-transfers.service';
import {
  StoreRecordBody,
  StoreRecordGuard,
  StoreRecordId,
} from '../common/store-record.guard';

@ApiTags('stock-transfers')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, StoreRecordGuard)
@StoreRecordId('stockTransfer')
@Controller('stock-transfers')
export class StockTransfersController {
  constructor(private readonly transfers: StockTransfersService) {}

  @Get()
  findAll(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.transfers.findAll({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @Get(':id')
  @ApiOperation({ summary: 'Read one stock transfer' })
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.transfers.findOne(id);
  }

  @StoreRecordBody({ sourceBranchId: 'branch', destinationBranchId: 'branch' })
  @Idempotent('transfer.create')
  @Post()
  @ApiOperation({
    summary: 'Request stock between two branches in the same store',
  })
  create(
    @Body() dto: CreateStockTransferDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.transfers.create(dto, user.userId);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Idempotent('transfer.approve')
  @Patch(':id/approve')
  @ApiOperation({
    summary: 'Approve a stock transfer request without moving stock',
  })
  approve(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.transfers.approve(id, user.userId);
  }

  @Idempotent('transfer.receive')
  @Patch(':id/receive')
  @ApiOperation({
    summary: 'Receive approved stock and write the paired movement entries',
  })
  receive(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.transfers.receive(id, user.userId);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Idempotent('transfer.cancel')
  @Patch(':id/cancel')
  @ApiOperation({
    summary: 'Cancel a request or approved transfer before receipt',
  })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.transfers.cancel(id, user.userId);
  }
}

import { Idempotent } from '../common/mutation-context';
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
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type CurrentUser as CurrentUserType,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import {
  assertStoreAccess,
  resolveTenantStoreId,
} from '../common/tenant-scope';
import { Role } from '../generated/prisma/enums';
import {
  CancelPurchaseOrderDto,
  CreatePurchaseOrderDto,
  GenerateLowStockPosDto,
  PurchaseOrderQueryDto,
  ReceivePurchaseOrderDto,
} from './dto/purchase-order.dto';
import { CreateSupplierDto, UpdateSupplierDto } from './dto/supplier.dto';
import { PurchaseOrdersService } from './purchase-orders.service';
import { SuppliersService } from './suppliers.service';
import {
  StoreRecordBody,
  StoreRecordGuard,
  StoreRecordId,
} from '../common/store-record.guard';

@ApiTags('suppliers')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, StoreRecordGuard)
@StoreRecordId('supplier')
@Controller('suppliers')
export class SuppliersController {
  constructor(private readonly suppliers: SuppliersService) {}

  @Get()
  findAll(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.suppliers.findAll({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Post()
  create(@Body() dto: CreateSupplierDto, @CurrentUser() user: CurrentUserType) {
    assertStoreAccess(user, dto.storeId);
    return this.suppliers.create(dto);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSupplierDto,
  ) {
    return this.suppliers.update(id, dto);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER)
  @Delete(':id')
  @ApiOperation({
    summary: 'Archive a supplier and preserve its purchase history',
  })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.suppliers.remove(id, user.userId);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER)
  @Patch(':id/restore')
  @ApiOperation({ summary: 'Bring back an archived supplier' })
  restore(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.suppliers.restore(id, user.userId);
  }
}

@ApiTags('purchase-orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, StoreRecordGuard)
@StoreRecordId('purchaseOrder')
@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(private readonly orders: PurchaseOrdersService) {}

  @Get()
  findAll(
    @Query() query: PurchaseOrderQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.orders.findAll({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Get('supplier-scorecard')
  @ApiOperation({
    summary:
      'Summarize supplier reliability: spend, fulfillment %, and on-time delivery rate',
  })
  supplierScorecard(
    @Query('storeId') storeId: string | undefined,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.orders.supplierScorecard(resolveTenantStoreId(user, storeId));
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.orders.findOne(id);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @StoreRecordBody({ branchId: 'branch', fallbackSupplierId: 'supplier' })
  @Post('generate-low-stock')
  @ApiOperation({
    summary:
      'Batch-generate purchase orders for low-stock items at a branch grouped by supplier',
  })
  generateLowStock(
    @Body() dto: GenerateLowStockPosDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.orders.generateLowStockOrders(dto, user.userId);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @StoreRecordBody({ branchId: 'branch', supplierId: 'supplier' })
  @Post()
  create(
    @Body() dto: CreatePurchaseOrderDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.orders.create(dto, user.userId);
  }

  @Idempotent('receipt')
  @Post(':id/receipts')
  @ApiOperation({
    summary:
      'Receive part or all of a purchase order and write the stock ledger',
  })
  receive(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReceivePurchaseOrderDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.orders.receive(id, dto, user.userId);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Patch(':id/cancel')
  @ApiOperation({
    summary:
      'Cancel an unreceived purchase order or short-close remaining quantities',
  })
  cancel(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CancelPurchaseOrderDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.orders.cancel(id, dto, user.userId);
  }
}

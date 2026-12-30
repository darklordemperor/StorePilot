import { Idempotent } from '../common/mutation-context';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RequireApiKeyScopes } from '../api-keys/api-key-scopes.decorator';
import {
  CurrentUser,
  type CurrentUser as CurrentUserType,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import {
  assertBranchAccess,
  assertStoreAccess,
  resolveTenantBranchId,
  resolveTenantStoreId,
} from '../common/tenant-scope';
import { Role } from '../generated/prisma/enums';
import { CreateSalesOrderDto } from './dto/create-sales-order.dto';
import { CreateSalesRefundDto } from './dto/create-sales-refund.dto';
import { SalesOrderQueryDto } from './dto/sales-order-query.dto';
import { SalesOrderReportQueryDto } from './dto/sales-order-report-query.dto';
import { UpdateDraftItemsDto } from './dto/update-draft-items.dto';
import { UpdateSalesOrderDto } from './dto/update-sales-order.dto';
import { SalesOrdersService } from './sales-orders.service';
import {
  StoreRecordBody,
  StoreRecordGuard,
  StoreRecordId,
} from '../common/store-record.guard';

@ApiTags('sales-orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, StoreRecordGuard)
@StoreRecordId('salesOrder')
@Controller('sales-orders')
export class SalesOrdersController {
  constructor(private readonly salesOrdersService: SalesOrdersService) {}

  @Idempotent('checkout')
  @Post()
  create(
    @Body() dto: CreateSalesOrderDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    assertStoreAccess(user, dto.storeId);
    assertBranchAccess(user, dto.branchId);
    return this.salesOrdersService.create(dto, user.userId);
  }

  @RequireApiKeyScopes('orders:read')
  @Get()
  findAll(
    @Query() query: SalesOrderQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.salesOrdersService.findAll({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
      branchId: resolveTenantBranchId(user, query.branchId),
    });
  }

  @Get('summary')
  @ApiOperation({ summary: 'Summarize all completed sales and count drafts' })
  @ApiOkResponse({
    schema: {
      type: 'object',
      properties: {
        completedTotal: { type: 'string', example: '120.50' },
        completedCount: { type: 'integer' },
        draftCount: { type: 'integer' },
      },
    },
  })
  summarize(@CurrentUser() user: CurrentUserType) {
    return this.salesOrdersService.summarize(resolveTenantStoreId(user));
  }

  @RequireApiKeyScopes('orders:read')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Get('report')
  @ApiOperation({
    summary: 'Retrieve the filtered sales report across all pages',
  })
  report(
    @Query() query: SalesOrderReportQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.salesOrdersService.report({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @RequireApiKeyScopes('orders:read')
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Get('report/stream')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header(
    'Content-Disposition',
    'attachment; filename="sales-orders-report.csv"',
  )
  @ApiOperation({
    summary:
      'Stream filtered sales report as chunked UTF-8 CSV using cursor batches',
  })
  streamReport(
    @Query() query: SalesOrderReportQueryDto,
    @CurrentUser() user: CurrentUserType,
  ): StreamableFile {
    const stream = this.salesOrdersService.streamReportCsv(
      {
        ...query,
        storeId: resolveTenantStoreId(user, query.storeId),
        branchId: resolveTenantBranchId(user, query.branchId),
      },
      user.role === Role.OWNER || user.role === Role.MANAGER,
    );
    return new StreamableFile(stream);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.salesOrdersService.findOne(id);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Idempotent('refund')
  @Post(':id/refunds')
  @ApiOperation({
    summary:
      'Refund selected sale line quantities and return them to branch stock',
  })
  refund(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateSalesRefundDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.salesOrdersService.refund(id, dto, user.userId);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Patch(':id/draft-items')
  @ApiOperation({
    summary: 'Save draft line items and recalculate the order total',
  })
  updateDraftItems(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDraftItemsDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.salesOrdersService.updateDraftItems(
      id,
      dto,
      user.userId,
      user.role,
    );
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @StoreRecordBody({ customerId: 'customer' })
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSalesOrderDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.salesOrdersService.update(id, dto, user.userId);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER)
  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.salesOrdersService.remove(id, user.userId);
  }
}

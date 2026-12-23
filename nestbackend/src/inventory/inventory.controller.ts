import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequireApiKeyScopes } from '../api-keys/api-key-scopes.decorator';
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
import { CreateInventoryStockDto } from './dto/create-inventory-stock.dto';
import { SaveReorderRuleDto } from './dto/save-reorder-rule.dto';
import { StockLevelsQueryDto } from './dto/stock-levels-query.dto';
import { UpdateInventoryStockDto } from './dto/update-inventory-stock.dto';
import { InventoryService } from './inventory.service';
import {
  StoreRecordBody,
  StoreRecordGuard,
  StoreRecordId,
} from '../common/store-record.guard';

@ApiTags('inventory-stock')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, StoreRecordGuard)
@StoreRecordId('inventoryStock')
@Controller('inventory-stock')
export class InventoryController {
  constructor(private readonly inventoryService: InventoryService) {}

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @StoreRecordBody({ branchId: 'branch', productId: 'product' })
  @Post()
  @ApiOperation({
    summary: 'Create an inventory balance and record its opening adjustment',
  })
  create(
    @Body() dto: CreateInventoryStockDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.inventoryService.create(dto, user.userId);
  }

  @RequireApiKeyScopes('inventory:read')
  @Get()
  findAll(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.inventoryService.findAll({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @Get('levels')
  @ApiOperation({
    summary: 'List stock with its reorder levels, one row per branch',
  })
  levels(
    @Query() query: StockLevelsQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.inventoryService.findLevels({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @Get('summary')
  @ApiOperation({ summary: 'Total value, units and number of low products' })
  summary(
    @Query() query: StockLevelsQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.inventoryService.summarize({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @Get('reorder-rules')
  @ApiOperation({ summary: 'List branch and product replenishment rules' })
  reorderRules(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.inventoryService.findReorderRules({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @StoreRecordBody({ branchId: 'branch', productId: 'product' })
  @Put('reorder-rules')
  @ApiOperation({
    summary: 'Set a minimum and target for an active product at a branch',
  })
  saveReorderRule(@Body() dto: SaveReorderRuleDto) {
    return this.inventoryService.saveReorderRule(dto);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.inventoryService.findOne(id);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Patch(':id')
  @ApiOperation({
    summary: 'Set an inventory balance and record an adjustment',
  })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateInventoryStockDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.inventoryService.update(id, dto, user.userId);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER)
  @Delete(':id')
  @ApiOperation({
    summary: 'Remove an inventory balance and record an adjustment to zero',
  })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.inventoryService.remove(id, user.userId);
  }
}

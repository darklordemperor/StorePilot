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
  assertStoreAccess,
  resolveTenantStoreId,
} from '../common/tenant-scope';
import { Role } from '../generated/prisma/enums';
import { BulkPriceUpdateDto } from './dto/bulk-price-update.dto';
import {
  CreateProductDto,
  UploadProductImageDto,
} from './dto/create-product.dto';
import { ImportProductsDto } from './dto/import-products.dto';
import { ProductsQueryDto } from './dto/products-query.dto';
import { SellableProductsQueryDto } from './dto/sellable-products-query.dto';
import { UpdateProductDto } from './dto/update-product.dto';
import { ProductsService } from './products.service';
import {
  StoreRecordBody,
  StoreRecordGuard,
  StoreRecordId,
} from '../common/store-record.guard';

@ApiTags('products')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, StoreRecordGuard)
@StoreRecordId('product')
@Controller('products')
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @StoreRecordBody({
    categoryId: 'category',
    parentProductId: 'product',
    preferredSupplierId: 'supplier',
    'bundleComponents.componentProductId': 'product',
  })
  @Post()
  create(@Body() dto: CreateProductDto, @CurrentUser() user: CurrentUserType) {
    assertStoreAccess(user, dto.storeId);
    return this.productsService.create(dto);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('import')
  @ApiOperation({
    summary: 'Validate (dry-run) or bulk import products and opening stock',
  })
  importCatalog(
    @Body() dto: ImportProductsDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    assertStoreAccess(user, dto.storeId);
    return this.productsService.importCatalog(dto, user.userId);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Post('bulk-price')
  @ApiOperation({
    summary: 'Bulk adjust active product prices and record price history',
  })
  bulkUpdatePrice(
    @Body() dto: BulkPriceUpdateDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    assertStoreAccess(user, dto.storeId);
    return this.productsService.bulkUpdatePrice(dto, user.userId);
  }

  @RequireApiKeyScopes('products:read')
  @Get()
  findAll(
    @Query() query: ProductsQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.productsService.findAll({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @Get('sellable')
  @ApiOperation({
    summary: 'Search products an order can contain, with stock at one branch',
  })
  findSellable(
    @Query() query: SellableProductsQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.productsService.findSellable({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.productsService.findOne(id);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Get(':id/price-history')
  @ApiOperation({ summary: 'List price and cost change history for a product' })
  priceHistory(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.productsService.priceHistory(id, user);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post(':id/image')
  @ApiOperation({
    summary:
      'Upload or set a validated product image (PNG/JPEG/WebP, max 2 MB)',
  })
  uploadImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UploadProductImageDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.productsService.uploadImage(id, dto.dataUrl, user);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @StoreRecordBody({
    categoryId: 'category',
    parentProductId: 'product',
    preferredSupplierId: 'supplier',
    'bundleComponents.componentProductId': 'product',
  })
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProductDto,
    @CurrentUser() user?: CurrentUserType,
  ) {
    return this.productsService.update(id, dto, user?.userId);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER)
  @Delete(':id')
  @ApiOperation({
    summary: 'Archive a product and preserve its inventory history',
  })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.productsService.remove(id, user.userId);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER)
  @Patch(':id/restore')
  @ApiOperation({
    summary: 'Bring back an archived product and offer it for sale',
  })
  restore(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.productsService.restore(id, user.userId);
  }
}

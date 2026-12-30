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
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { RequireApiKeyScopes } from '../api-keys/api-key-scopes.decorator';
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
import { CreateCustomerDto } from './dto/create-customer.dto';
import { ImportCustomersDto } from './dto/import-customers.dto';
import {
  CreateCustomerSegmentDto,
  CustomerDirectoryQueryDto,
  CustomerSegmentRulesDto,
} from './dto/customer-segment.dto';
import { UpdateCustomerDto } from './dto/update-customer.dto';
import { CustomersService } from './customers.service';
import { AdjustCustomerPointsDto } from './dto/adjust-customer-points.dto';
import { StoreRecordGuard, StoreRecordId } from '../common/store-record.guard';

@ApiTags('customers')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, StoreRecordGuard)
@StoreRecordId('customer')
@Controller('customers')
export class CustomersController {
  constructor(private readonly customersService: CustomersService) {}

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Post()
  create(@Body() dto: CreateCustomerDto, @CurrentUser() user: CurrentUserType) {
    assertStoreAccess(user, dto.storeId);
    return this.customersService.create(dto);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post('import')
  importCustomers(
    @Body() dto: ImportCustomersDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    assertStoreAccess(user, dto.storeId);
    return this.customersService.importCustomers(dto);
  }

  @RequireApiKeyScopes('customers:read')
  @Get()
  findAll(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.customersService.findAll({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @Get('directory')
  directory(
    @Query() query: CustomerDirectoryQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.customersService.directory({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @Get('segments')
  segments(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.customersService.segments({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Post('segments')
  createSegment(
    @Body() dto: CreateCustomerSegmentDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    assertStoreAccess(user, dto.storeId);
    return this.customersService.createSegment(dto);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @StoreRecordId('customerSegment')
  @Put('segments/:id')
  replaceSegment(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CustomerSegmentRulesDto,
  ) {
    return this.customersService.replaceSegment(id, dto);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @StoreRecordId('customerSegment')
  @Delete('segments/:id')
  removeSegment(@Param('id', ParseUUIDPipe) id: string) {
    return this.customersService.removeSegment(id);
  }

  @Get(':id/purchases')
  purchases(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationQueryDto,
  ) {
    return this.customersService.purchases(id, query);
  }

  @Get(':id/points')
  points(@Param('id', ParseUUIDPipe) id: string) {
    return this.customersService.points(id);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Idempotent('points.adjust')
  @Post(':id/points')
  adjustPoints(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustCustomerPointsDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.customersService.adjustPoints(id, dto, user.userId);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.customersService.findOne(id);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCustomerDto,
  ) {
    return this.customersService.update(id, dto);
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER)
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.customersService.remove(id);
  }
}

import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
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
  StoreRecordBody,
  StoreRecordGuard,
  StoreRecordId,
} from '../common/store-record.guard';
import {
  assertBranchAccess,
  resolveTenantBranchId,
  resolveTenantStoreId,
} from '../common/tenant-scope';
import { Role } from '../generated/prisma/enums';
import { CreateHeldCartDto } from './dto/held-cart.dto';
import { HeldCartsService } from './held-carts.service';

@ApiTags('held-carts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, StoreRecordGuard)
@Roles(Role.OWNER, Role.MANAGER, Role.STAFF)
@StoreRecordId('heldCart')
@Controller('held-carts')
export class HeldCartsController {
  constructor(private readonly heldCarts: HeldCartsService) {}

  @Get()
  @ApiOperation({ summary: 'List the carts that a branch put aside' })
  findAll(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.heldCarts.findAll({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
      branchId: resolveTenantBranchId(user, query.branchId),
    });
  }

  @StoreRecordBody({ branchId: 'branch', 'form.customerId': 'customer' })
  @Post()
  @ApiOperation({ summary: 'Put a cart aside for any register of the branch' })
  create(@Body() dto: CreateHeldCartDto, @CurrentUser() user: CurrentUserType) {
    assertBranchAccess(user, dto.branchId);
    return this.heldCarts.create(dto, user.userId);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Remove a held cart and return it, to resume or discard it',
  })
  take(@Param('id', ParseUUIDPipe) id: string) {
    return this.heldCarts.take(id);
  }
}

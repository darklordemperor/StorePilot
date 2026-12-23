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
import { resolveTenantStoreId } from '../common/tenant-scope';
import { Role } from '../generated/prisma/enums';
import {
  OpenStockCountDto,
  ReviewStockCountDto,
  StockCountQueryDto,
  SubmitStockCountDto,
} from './dto/stock-count.dto';
import { StockCountsService } from './stock-counts.service';
import {
  StoreRecordBody,
  StoreRecordGuard,
  StoreRecordId,
} from '../common/store-record.guard';

@ApiTags('stock-counts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, StoreRecordGuard)
@StoreRecordId('stockCount')
@Controller('stock-counts')
export class StockCountsController {
  constructor(private readonly counts: StockCountsService) {}

  @Get()
  findAll(
    @Query() query: StockCountQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.counts.findAll({
      ...query,
      storeId: resolveTenantStoreId(user, query.storeId),
    });
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.counts.findOne(id);
  }

  @StoreRecordBody({ branchId: 'branch' })
  @Post()
  @ApiOperation({
    summary: 'Open a physical count and capture starting stock balances',
  })
  open(@Body() dto: OpenStockCountDto, @CurrentUser() user: CurrentUserType) {
    return this.counts.open(dto, user.userId);
  }

  @Patch(':id/submit')
  submit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitStockCountDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.counts.submit(id, dto, user.userId);
  }

  @Patch(':id/review')
  @UseGuards(RolesGuard)
  @Roles(Role.OWNER, Role.MANAGER)
  @ApiOperation({
    summary:
      'Reconcile reviewed quantities, or require a recount, with a recorded reason',
  })
  review(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReviewStockCountDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.counts.review(id, dto, user.userId);
  }
}

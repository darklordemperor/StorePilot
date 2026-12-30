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
import {
  AdjustGiftCardDto,
  CreateGiftCardDto,
  RedeemGiftCardDto,
  TopUpGiftCardDto,
  UpdateGiftCardStatusDto,
} from './dto/gift-card.dto';
import { GiftCardsService } from './gift-cards.service';
import {
  StoreRecordBody,
  StoreRecordGuard,
} from '../common/store-record.guard';

@ApiTags('gift-cards')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, StoreRecordGuard)
@Controller('gift-cards')
export class GiftCardsController {
  constructor(private readonly giftCardsService: GiftCardsService) {}

  @Get()
  @Roles(Role.OWNER, Role.MANAGER, Role.STAFF)
  findAll(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.giftCardsService.findAll(query, user);
  }

  @Get('lookup')
  @Roles(Role.OWNER, Role.MANAGER, Role.STAFF)
  lookup(
    @Query('storeId', ParseUUIDPipe) storeId: string,
    @Query('code') code: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.giftCardsService.lookup(storeId, code ?? '', user);
  }

  @StoreRecordBody({ customerId: 'customer' })
  @Idempotent('card.issue')
  @Post()
  @Roles(Role.OWNER, Role.MANAGER)
  create(@Body() dto: CreateGiftCardDto, @CurrentUser() user: CurrentUserType) {
    return this.giftCardsService.create(dto, user);
  }

  @StoreRecordBody({ salesOrderId: 'salesOrder' })
  @Idempotent('card.redeem')
  @Post('redeem')
  @Roles(Role.OWNER, Role.MANAGER, Role.STAFF)
  redeem(@Body() dto: RedeemGiftCardDto, @CurrentUser() user: CurrentUserType) {
    return this.giftCardsService.redeem(dto, user);
  }

  @Idempotent('card.adjust')
  @Post(':id/adjust')
  @Roles(Role.OWNER, Role.MANAGER)
  adjust(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AdjustGiftCardDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.giftCardsService.adjust(id, dto, user);
  }

  @Idempotent('card.topUp')
  @Post(':id/top-up')
  @Roles(Role.OWNER, Role.MANAGER)
  topUp(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: TopUpGiftCardDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.giftCardsService.topUp(id, dto, user);
  }

  @Idempotent('card.status')
  @Patch(':id/status')
  @Roles(Role.OWNER, Role.MANAGER)
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateGiftCardStatusDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.giftCardsService.setStatus(id, dto.isActive, user);
  }
}

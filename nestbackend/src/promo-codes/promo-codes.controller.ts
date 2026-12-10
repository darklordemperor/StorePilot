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
import { Role } from '../generated/prisma/enums';
import {
  CreatePromoCodeDto,
  PromoCodeQueryDto,
  UpdatePromoCodeDto,
  ValidatePromoCodeDto,
} from './dto/promo-code.dto';
import { PromoCodesService } from './promo-codes.service';

@ApiTags('Promo Codes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('promo-codes')
export class PromoCodesController {
  constructor(private readonly promoCodesService: PromoCodesService) {}

  @Get()
  @Roles(Role.OWNER, Role.MANAGER, Role.STAFF)
  @ApiOperation({ summary: 'List store promo codes' })
  findAll(
    @Query() query: PromoCodeQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.promoCodesService.findAll(query, user);
  }

  @Post('validate')
  @Roles(Role.OWNER, Role.MANAGER, Role.STAFF)
  @ApiOperation({ summary: 'Validate a promo code and preview discount' })
  validate(
    @Body() dto: ValidatePromoCodeDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.promoCodesService.validate(dto, user);
  }

  @Post()
  @Roles(Role.OWNER, Role.MANAGER)
  @ApiOperation({ summary: 'Create a store promo code' })
  create(
    @Body() dto: CreatePromoCodeDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.promoCodesService.create(dto, user);
  }

  @Patch(':id')
  @Roles(Role.OWNER, Role.MANAGER)
  @ApiOperation({ summary: 'Update a promo code' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePromoCodeDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.promoCodesService.update(id, dto, user);
  }

  @Delete(':id')
  @Roles(Role.OWNER)
  @ApiOperation({ summary: 'Delete a promo code' })
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.promoCodesService.remove(id, user);
  }
}

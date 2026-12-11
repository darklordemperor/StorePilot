import { Body, Controller, Get, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Role } from '../generated/prisma/enums';
import { UpsertCurrencyRateDto } from './dto/upsert-currency-rate.dto';
import { FxRatesService } from './fx-rates.service';

@ApiTags('fx-rates')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('fx-rates')
export class FxRatesController {
  constructor(private readonly fxRatesService: FxRatesService) {}

  @Get()
  @ApiOperation({ summary: 'List configured multi-currency exchange rates' })
  findAll() {
    return this.fxRatesService.findAll();
  }

  @UseGuards(RolesGuard)
  @Roles(Role.OWNER)
  @Put()
  @ApiOperation({ summary: 'Create or update a currency exchange rate' })
  upsert(@Body() dto: UpsertCurrencyRateDto) {
    return this.fxRatesService.upsert(dto);
  }
}

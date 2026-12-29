import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type CurrentUser as Actor,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Role } from '../generated/prisma/enums';
import { FinanceQuery, ReviewFindingDto } from './finance.dto';
import { FinanceService } from './finance.service';

@ApiTags('Finance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('finance')
export class FinanceController {
  constructor(private readonly finance: FinanceService) {}
  @Get()
  @Roles(Role.OWNER, Role.MANAGER)
  list(@Query() query: FinanceQuery, @CurrentUser() actor: Actor) {
    return this.finance.list(query, actor);
  }
  @Get(':id')
  @Roles(Role.OWNER, Role.MANAGER)
  detail(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: FinanceQuery,
    @CurrentUser() actor: Actor,
  ) {
    return this.finance.detail(id, query, actor);
  }
  @Post(':id/reviews')
  @Roles(Role.OWNER, Role.MANAGER)
  review(
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: FinanceQuery,
    @Body() body: ReviewFindingDto,
    @CurrentUser() actor: Actor,
  ) {
    return this.finance.review(id, query, body, actor);
  }
}

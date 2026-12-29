import { Body, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  type CurrentUser as Actor,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { Role } from '../generated/prisma/enums';
import { ConfirmPlan, PlanQuery } from './plan.dto';
import { SupplyService } from './supply.service';

@ApiTags('supply')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('supply')
export class SupplyController {
  constructor(private readonly service: SupplyService) {}
  @Get('plan')
  @Roles(Role.OWNER, Role.MANAGER)
  @ApiOperation({
    summary:
      'Review inventory health and a page of proposed transfers and purchase orders',
  })
  preview(@Query() query: PlanQuery, @CurrentUser() user: Actor) {
    return this.service.preview(query, user);
  }

  @Post('confirm')
  @Roles(Role.OWNER, Role.MANAGER)
  @ApiOperation({
    summary:
      'Revalidate and commit exactly the quoted page using a unique request ID',
  })
  confirm(
    @Query() query: PlanQuery,
    @Body() body: ConfirmPlan,
    @CurrentUser() user: Actor,
  ) {
    return this.service.confirm(query, body, user);
  }
}

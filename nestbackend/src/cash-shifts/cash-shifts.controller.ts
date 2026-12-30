import { Idempotent } from '../common/mutation-context';
import {
  Body,
  Controller,
  Get,
  Param,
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
import {
  assertBranchAccess,
  resolveTenantBranchId,
} from '../common/tenant-scope';
import { Role } from '../generated/prisma/enums';
import { CashShiftsService } from './cash-shifts.service';
import {
  AddCashShiftMovementDto,
  CashShiftQueryDto,
  CloseCashShiftDto,
  OpenCashShiftDto,
  ReviewCashShiftDto,
} from './dto/cash-shift.dto';

@ApiTags('Cash Shifts')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('cash-shifts')
export class CashShiftsController {
  constructor(private readonly cashShiftsService: CashShiftsService) {}

  @Get()
  @Roles(Role.OWNER, Role.MANAGER, Role.STAFF)
  @ApiOperation({ summary: 'List branch cash drawer shifts' })
  findAll(
    @Query() query: CashShiftQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.cashShiftsService.findAll(
      { ...query, branchId: resolveTenantBranchId(user, query.branchId) },
      user,
    );
  }

  @Post('open')
  @Roles(Role.OWNER, Role.MANAGER, Role.STAFF)
  @ApiOperation({ summary: 'Open a new cash drawer shift for a branch' })
  open(@Body() dto: OpenCashShiftDto, @CurrentUser() user: CurrentUserType) {
    assertBranchAccess(user, dto.branchId);
    return this.cashShiftsService.open(dto, user);
  }

  @Idempotent('shift.close')
  @Patch(':id/close')
  @Roles(Role.OWNER, Role.MANAGER, Role.STAFF)
  @ApiOperation({ summary: 'Close an open cash drawer shift and reconcile' })
  close(
    @Param('id') id: string,
    @Body() dto: CloseCashShiftDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.cashShiftsService.close(id, dto, user);
  }

  @Patch(':id/review')
  @Roles(Role.OWNER, Role.MANAGER)
  @ApiOperation({
    summary: 'Mark a closed shift whose cash did not match as reviewed',
  })
  review(
    @Param('id') id: string,
    @Body() dto: ReviewCashShiftDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.cashShiftsService.review(id, dto, user);
  }

  @Post(':id/movements')
  @Roles(Role.OWNER, Role.MANAGER, Role.STAFF)
  @ApiOperation({ summary: 'Record a mid-shift cash in/out or safe drop' })
  addMovement(
    @Param('id') id: string,
    @Body() dto: AddCashShiftMovementDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.cashShiftsService.addMovement(id, dto, user);
  }

  @Get(':id/z-report')
  @Roles(Role.OWNER, Role.MANAGER, Role.STAFF)
  @ApiOperation({ summary: 'Generate End-of-Day Z-Report for a cash shift' })
  zReport(@Param('id') id: string, @CurrentUser() user: CurrentUserType) {
    return this.cashShiftsService.zReport(id, user);
  }
}

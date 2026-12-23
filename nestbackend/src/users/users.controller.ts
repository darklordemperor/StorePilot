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
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';
import { UsersService } from './users.service';
import {
  StoreRecordBody,
  StoreRecordGuard,
  StoreRecordId,
} from '../common/store-record.guard';
import { assertStoreAccess } from '../common/tenant-scope';

@ApiTags('users')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard, StoreRecordGuard)
@StoreRecordId('user')
@Roles(Role.OWNER)
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @StoreRecordBody({ branchId: 'branch' })
  @Post()
  create(@Body() dto: CreateUserDto, @CurrentUser() user: CurrentUserType) {
    assertStoreAccess(user, dto.storeId);
    return this.usersService.create({
      ...dto,
      storeId: dto.storeId ?? user.storeId ?? undefined,
    });
  }

  @Get()
  findAll(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    assertStoreAccess(user, query.storeId);
    return this.usersService.findAll(query, user.storeId);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.usersService.findOne(id);
  }

  @StoreRecordBody({ branchId: 'branch' })
  @Patch(':id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateUserDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    assertStoreAccess(user, dto.storeId);
    // An owner without a store manages all of them, so one store's owner may
    // neither remove a store nor make an owner without one.
    const keepsStore = dto.storeId === null || dto.role === Role.OWNER;
    return this.usersService.update(
      id,
      user.storeId && keepsStore ? { ...dto, storeId: user.storeId } : dto,
      user.userId,
    );
  }

  @Delete(':id')
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.usersService.remove(id, user.userId);
  }
}

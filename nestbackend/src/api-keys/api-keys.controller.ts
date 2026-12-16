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
import { Throttle } from '@nestjs/throttler';
import {
  CurrentUser,
  type CurrentUser as CurrentUserType,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { PaginationQueryDto } from '../common/dto/pagination-query.dto';
import { Role } from '../generated/prisma/enums';
import { ApiKeysService } from './api-keys.service';
import { CreateApiKeyDto, RotateApiKeyDto } from './dto/api-key.dto';

@ApiTags('api-keys')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.OWNER)
@Controller('api-keys')
export class ApiKeysController {
  constructor(private readonly apiKeysService: ApiKeysService) {}

  @Get()
  @ApiOperation({ summary: 'List store-scoped API keys (metadata only)' })
  findAll(
    @Query() query: PaginationQueryDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.apiKeysService.findAll(query, user);
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post()
  @ApiOperation({
    summary: 'Create a store-scoped API key (returns plaintext key once)',
  })
  create(@Body() dto: CreateApiKeyDto, @CurrentUser() user: CurrentUserType) {
    return this.apiKeysService.create(dto, user);
  }

  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  @Post(':id/rotate')
  @ApiOperation({
    summary: 'Atomically revoke an API key and issue a replacement key',
  })
  rotate(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RotateApiKeyDto,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.apiKeysService.rotate(id, dto, user);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Revoke a store-scoped API key' })
  revoke(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: CurrentUserType,
  ) {
    return this.apiKeysService.revoke(id, user);
  }
}

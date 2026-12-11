import {
  Controller,
  MessageEvent,
  Query,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Observable } from 'rxjs';
import {
  CurrentUser,
  type CurrentUser as CurrentUserType,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { resolveTenantStoreId } from '../common/tenant-scope';
import { EventsService } from './events.service';

@ApiTags('events')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('events')
export class EventsController {
  constructor(private readonly eventsService: EventsService) {}

  @Sse('stream')
  @ApiOperation({
    summary:
      'Subscribe to real-time store operational events via Server-Sent Events (SSE)',
  })
  stream(
    @CurrentUser() user: CurrentUserType,
    @Query('storeId') storeId?: string,
  ): Observable<MessageEvent> {
    const scopedStoreId = resolveTenantStoreId(user, storeId);
    return this.eventsService.stream(scopedStoreId);
  }
}

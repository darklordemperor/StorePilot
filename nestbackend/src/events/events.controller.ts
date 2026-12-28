import {
  Controller,
  MessageEvent,
  Query,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Observable, concatMap, filter, interval, takeUntil } from 'rxjs';
import { isSessionActive } from '../auth/active-session';
import {
  CurrentUser,
  type CurrentUser as CurrentUserType,
} from '../auth/current-user.decorator';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { resolveTenantStoreId } from '../common/tenant-scope';
import { PrismaService } from '../prisma/prisma.service';
import { EventsService } from './events.service';

/** A stream stays open, so it checks again whether its user is signed in. */
const SESSION_CHECK_MS = 30_000;

@ApiTags('events')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('events')
export class EventsController {
  constructor(
    private readonly eventsService: EventsService,
    private readonly prisma: PrismaService,
  ) {}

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
    const signedOut = interval(SESSION_CHECK_MS).pipe(
      concatMap(() =>
        // Reconnect through authentication if access can no longer be confirmed.
        isSessionActive(this.prisma, user).catch(() => false),
      ),
      filter((isActive) => !isActive),
    );
    return this.eventsService.stream(scopedStoreId).pipe(takeUntil(signedOut));
  }
}

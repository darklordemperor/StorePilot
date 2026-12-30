import { OutboxService } from './outbox.service';
import { Global, Module } from '@nestjs/common';
import { CacheService } from './cache.service';
import { HistoryRetentionService } from './history-retention.service';
import { JobQueueService } from './job-queue.service';

@Global()
@Module({
  providers: [
    OutboxService,
    CacheService,
    JobQueueService,
    HistoryRetentionService,
  ],
  exports: [OutboxService, CacheService, JobQueueService],
})
export class ScaleModule {}

import { Global, Module } from '@nestjs/common';
import { CacheService } from './cache.service';
import { HistoryRetentionService } from './history-retention.service';
import { JobQueueService } from './job-queue.service';

@Global()
@Module({
  providers: [CacheService, JobQueueService, HistoryRetentionService],
  exports: [CacheService, JobQueueService],
})
export class ScaleModule {}

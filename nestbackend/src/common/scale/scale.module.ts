import { Global, Module } from '@nestjs/common';
import { CacheService } from './cache.service';
import { JobQueueService } from './job-queue.service';

@Global()
@Module({
  providers: [CacheService, JobQueueService],
  exports: [CacheService, JobQueueService],
})
export class ScaleModule {}

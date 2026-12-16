import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';

export interface EnqueueOptions {
  maxAttempts?: number;
  backoffMs?: number;
}

export interface DeadLetterEntry {
  name: string;
  error: string;
  attempts: number;
  failedAt: string;
}

interface QueuedJob {
  name: string;
  handler: () => Promise<void>;
  attempt: number;
  maxAttempts: number;
  backoffMs: number;
}

@Injectable()
export class JobQueueService implements OnModuleDestroy {
  private readonly logger = new Logger(JobQueueService.name);
  private readonly queue: QueuedJob[] = [];
  private readonly deadLetters: DeadLetterEntry[] = [];
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private readonly concurrency = Math.max(
    1,
    Number(process.env.JOB_QUEUE_CONCURRENCY) || 4,
  );
  private active = 0;
  private completed = 0;
  private failed = 0;
  private shuttingDown = false;

  enqueue(
    name: string,
    handler: () => Promise<void>,
    options: EnqueueOptions = {},
  ): void {
    if (this.shuttingDown) {
      return;
    }
    this.queue.push({
      name,
      handler,
      attempt: 1,
      maxAttempts: Math.max(1, options.maxAttempts ?? 3),
      backoffMs: Math.max(50, options.backoffMs ?? 500),
    });
    this.drain();
  }

  stats() {
    return {
      queued: this.queue.length,
      active: this.active,
      completed: this.completed,
      failed: this.failed,
      deadLetters: this.deadLetters.length,
      concurrency: this.concurrency,
    };
  }

  getDeadLetters(): DeadLetterEntry[] {
    return [...this.deadLetters];
  }

  onModuleDestroy(): void {
    this.shuttingDown = true;
    for (const timer of this.timers) {
      clearTimeout(timer);
    }
    this.timers.clear();
  }

  private drain(): void {
    while (
      !this.shuttingDown &&
      this.active < this.concurrency &&
      this.queue.length > 0
    ) {
      const job = this.queue.shift();
      if (!job) break;
      this.active += 1;
      void this.execute(job);
    }
  }

  private async execute(job: QueuedJob): Promise<void> {
    try {
      await job.handler();
      this.completed += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (job.attempt < job.maxAttempts && !this.shuttingDown) {
        const delay = job.backoffMs * 2 ** (job.attempt - 1);
        const timer = setTimeout(() => {
          this.timers.delete(timer);
          if (!this.shuttingDown) {
            this.queue.push({ ...job, attempt: job.attempt + 1 });
            this.drain();
          }
        }, delay);
        timer.unref?.();
        this.timers.add(timer);
      } else {
        this.failed += 1;
        this.deadLetters.push({
          name: job.name,
          error: message.slice(0, 300),
          attempts: job.attempt,
          failedAt: new Date().toISOString(),
        });
        if (this.deadLetters.length > 100) {
          this.deadLetters.shift();
        }
        this.logger.warn(
          `Job "${job.name}" moved to DLQ after ${job.attempt} attempt(s): ${message}`,
        );
      }
    } finally {
      this.active -= 1;
      this.drain();
    }
  }
}

import { Logger } from '@nestjs/common';
import { appendFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';

type ApiErrorLogEntry = {
  id: string;
  timestamp: string;
  code: string;
  statusCode: number;
  method: string;
  route: string | null;
  userId: string | null;
};

export class ApiErrorLog {
  private readonly logger = new Logger(ApiErrorLog.name);
  private pendingWrite = Promise.resolve();

  constructor(
    private readonly filePath = process.env.API_ERROR_LOG_FILE?.trim() ||
      join('logs', 'api-errors.jsonl'),
  ) {}

  write(entry: ApiErrorLogEntry): Promise<void> {
    this.pendingWrite = this.pendingWrite
      .then(async () => {
        await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
        await appendFile(this.filePath, `${JSON.stringify(entry)}\n`, {
          encoding: 'utf8',
          mode: 0o600,
        });
      })
      .catch(() => {
        this.logger.error(`Could not write API error ${entry.id} to the log`);
      });

    return this.pendingWrite;
  }
}

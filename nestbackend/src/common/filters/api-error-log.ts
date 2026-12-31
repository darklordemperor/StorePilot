import { Logger } from '@nestjs/common';
import {
  appendFile,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';

export type ApiErrorLogEntry = {
  storeId?: string;
  requestId?: string;
  id: string;
  timestamp: string;
  code: string;
  statusCode: number;
  method: string;
  route: string | null;
  userId: string | null;
};

export type ApiErrorLogQuery = {
  storeId?: string;
  errorId?: string;
  statusCode?: number;
  limit?: number;
};

const DEFAULT_MAX_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_FILES = 3;

export class ApiErrorLog {
  private readonly logger = new Logger(ApiErrorLog.name);
  private pendingWrite = Promise.resolve();

  constructor(
    private readonly filePath = process.env.API_ERROR_LOG_FILE?.trim() ||
      join('logs', 'api-errors.jsonl'),
    private readonly maxBytes = Number(process.env.API_ERROR_LOG_MAX_BYTES) ||
      DEFAULT_MAX_BYTES,
    private readonly maxFiles = Number(process.env.API_ERROR_LOG_MAX_FILES) ||
      DEFAULT_MAX_FILES,
  ) {}

  write(entry: ApiErrorLogEntry): Promise<void> {
    this.pendingWrite = this.pendingWrite
      .then(async () => {
        await mkdir(dirname(this.filePath), { recursive: true, mode: 0o700 });
        await this.rotateIfNeeded();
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

  async readRecent(query: ApiErrorLogQuery = {}): Promise<ApiErrorLogEntry[]> {
    await this.pendingWrite;
    const limit = Math.min(Math.max(query.limit ?? 50, 1), 200);
    const errorId = query.errorId?.trim().toLowerCase();
    const candidates = [this.filePath];
    for (let i = 1; i <= this.maxFiles; i++) {
      candidates.push(`${this.filePath}.${i}`);
    }

    const entries: ApiErrorLogEntry[] = [];
    for (const candidate of candidates) {
      if (entries.length >= limit) break;
      let content: string;
      try {
        content = await readFile(candidate, 'utf8');
      } catch {
        continue;
      }
      const lines = content.split('\n');
      for (
        let idx = lines.length - 1;
        idx >= 0 && entries.length < limit;
        idx--
      ) {
        const line = lines[idx]?.trim();
        if (!line) continue;
        try {
          const parsed = JSON.parse(line) as ApiErrorLogEntry;
          if (matchesEntry(parsed, query, errorId)) entries.push(parsed);
        } catch {
          // Ignore malformed log lines
        }
      }
    }

    return entries;
  }

  private async rotateIfNeeded(): Promise<void> {
    if (this.maxBytes <= 0 || this.maxFiles <= 0) return;
    let currentSize = 0;
    try {
      const info = await stat(this.filePath);
      currentSize = info.size;
    } catch {
      return;
    }

    if (currentSize < this.maxBytes) return;

    await rm(`${this.filePath}.${this.maxFiles}`, { force: true });
    for (let i = this.maxFiles - 1; i >= 1; i--) {
      try {
        await rename(`${this.filePath}.${i}`, `${this.filePath}.${i + 1}`);
      } catch {
        // Older archive might not exist yet
      }
    }
    try {
      await rename(this.filePath, `${this.filePath}.1`);
    } catch {
      // Ignore if file disappeared concurrently
    }
  }
}

function matchesEntry(
  entry: ApiErrorLogEntry,
  query: ApiErrorLogQuery,
  errorId?: string,
) {
  if (query.storeId && entry.storeId !== query.storeId) return false;
  if (errorId && !entry.id.toLowerCase().includes(errorId)) return false;
  return (
    query.statusCode === undefined || entry.statusCode === query.statusCode
  );
}

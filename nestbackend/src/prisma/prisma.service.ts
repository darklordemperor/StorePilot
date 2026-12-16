import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    const connectionString = process.env.DATABASE_URL;

    if (!connectionString) {
      throw new Error('DATABASE_URL is required');
    }

    const max = Math.max(2, Number(process.env.DB_POOL_MAX) || 15);
    const idleTimeoutMillis = Number(process.env.DB_POOL_IDLE_MS) || 30_000;
    const connectionTimeoutMillis =
      Number(process.env.DB_POOL_CONNECT_TIMEOUT_MS) || 5_000;

    super({
      adapter: new PrismaPg({
        connectionString,
        max,
        idleTimeoutMillis,
        connectionTimeoutMillis,
      }),
    });
  }

  async onModuleInit() {
    await this.$connect();
    this.logger.log(
      `PostgreSQL pool connected (max=${Number(process.env.DB_POOL_MAX) || 15})`,
    );
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}

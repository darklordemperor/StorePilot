import { webhookCircuit } from '../common/scale/resilience';
import { createHmac, randomBytes } from 'node:crypto';
import {
  Injectable,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import type { CurrentUser } from '../auth/current-user.decorator';
import {
  PaginationQueryDto,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import { JobQueueService } from '../common/scale/job-queue.service';
import {
  assertStoreAccess,
  resolveTenantStoreId,
} from '../common/tenant-scope';
import type { Prisma } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateWebhookDto, UpdateWebhookDto } from './dto/webhook.dto';
import { assertWebhookUrl, postWebhook } from './webhook-request';

export function signWebhookPayload(secret: string, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`;
}

const WEBHOOK_DELIVERY_JOB = 'webhook.deliver';

interface WebhookDeliveryJob {
  endpointId: string;
  event: string;
  payload: Record<string, unknown>;
}

@Injectable()
export class WebhooksService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly jobQueue?: JobQueueService,
  ) {}

  onModuleInit() {
    this.jobQueue?.register<WebhookDeliveryJob>(
      WEBHOOK_DELIVERY_JOB,
      (job, attempt) => this.runDeliveryJob(job, attempt),
    );
  }

  findAll(query: PaginationQueryDto, user?: CurrentUser) {
    const storeId = resolveTenantStoreId(user, query.storeId);
    return this.prisma.webhookEndpoint.findMany({
      where: { storeId },
      select: {
        id: true,
        storeId: true,
        url: true,
        events: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { createdAt: 'desc' },
      skip: resolvePaginationSkip(query),
      take: query.limit ?? 50,
    });
  }

  create(dto: CreateWebhookDto, user?: CurrentUser) {
    assertStoreAccess(user, dto.storeId);
    assertWebhookUrl(dto.url.trim());
    const secret = dto.secret?.trim() || randomBytes(24).toString('hex');
    return this.prisma.webhookEndpoint.create({
      data: {
        storeId: dto.storeId,
        url: dto.url.trim(),
        secret,
        events: Array.from(
          new Set(dto.events.map((e) => e.trim().toUpperCase())),
        ),
      },
    });
  }

  async update(id: string, dto: UpdateWebhookDto, user?: CurrentUser) {
    const existing = await this.prisma.webhookEndpoint.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`Webhook endpoint ${id} not found`);
    }
    assertStoreAccess(user, existing.storeId);
    if (dto.url) assertWebhookUrl(dto.url.trim());
    return this.prisma.webhookEndpoint.update({
      where: { id },
      data: {
        url: dto.url?.trim(),
        events: dto.events
          ? Array.from(new Set(dto.events.map((e) => e.trim().toUpperCase())))
          : undefined,
        isActive: dto.isActive,
      },
      select: {
        id: true,
        storeId: true,
        url: true,
        events: true,
        isActive: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }

  async remove(id: string, user?: CurrentUser) {
    const existing = await this.prisma.webhookEndpoint.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`Webhook endpoint ${id} not found`);
    }
    assertStoreAccess(user, existing.storeId);
    return this.prisma.webhookEndpoint.delete({
      where: { id },
      select: { id: true, url: true },
    });
  }

  async deliveries(endpointId: string, user?: CurrentUser) {
    const endpoint = await this.prisma.webhookEndpoint.findUnique({
      where: { id: endpointId },
    });
    if (!endpoint) {
      throw new NotFoundException(`Webhook endpoint ${endpointId} not found`);
    }
    assertStoreAccess(user, endpoint.storeId);
    return this.prisma.webhookDelivery.findMany({
      where: { webhookEndpointId: endpointId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  /** Pass `tx` so the deliveries are queued only if the caller's change commits. */
  async dispatch(
    storeId: string,
    event: string,
    payload: Record<string, unknown>,
    tx?: Prisma.TransactionClient,
  ) {
    const endpoints = await (tx ?? this.prisma).webhookEndpoint.findMany({
      where: {
        storeId,
        isActive: true,
        events: { has: event },
      },
    });
    const results: Array<{ endpointId: string; success: boolean }> = [];
    for (const endpoint of endpoints) {
      if (this.jobQueue) {
        await this.jobQueue.enqueue(
          WEBHOOK_DELIVERY_JOB,
          { endpointId: endpoint.id, event, payload },
          {
            name: `webhook:${event}:${endpoint.id}`,
            maxAttempts: 3,
            backoffMs: 1_000,
          },
          tx,
        );
        results.push({ endpointId: endpoint.id, success: true });
      } else {
        const delivery = await this.deliverToEndpoint(endpoint, event, payload);
        results.push({ endpointId: endpoint.id, success: delivery.success });
      }
    }
    return results;
  }

  async retryDelivery(deliveryId: string, user?: CurrentUser) {
    const existing = await this.prisma.webhookDelivery.findUnique({
      where: { id: deliveryId },
      include: { webhookEndpoint: true },
    });
    if (!existing) {
      throw new NotFoundException(`Webhook delivery ${deliveryId} not found`);
    }
    assertStoreAccess(user, existing.webhookEndpoint.storeId);
    return this.deliverToEndpoint(
      existing.webhookEndpoint,
      existing.event,
      existing.payload as Record<string, unknown>,
      existing.attempts + 1,
    );
  }

  async rotateSecret(id: string, user?: CurrentUser) {
    const existing = await this.prisma.webhookEndpoint.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`Webhook endpoint ${id} not found`);
    }
    assertStoreAccess(user, existing.storeId);
    const nextSecret = randomBytes(24).toString('hex');
    const previousSecretExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    return this.prisma.webhookEndpoint.update({
      where: { id },
      data: {
        secret: nextSecret,
        previousSecret: existing.secret,
        previousSecretExpiresAt,
      },
      select: {
        id: true,
        storeId: true,
        url: true,
        secret: true,
        previousSecretExpiresAt: true,
        updatedAt: true,
      },
    });
  }

  private async runDeliveryJob(job: WebhookDeliveryJob, attempt: number) {
    // Loaded at delivery time so the secret is never copied into the job.
    const endpoint = await this.prisma.webhookEndpoint.findUnique({
      where: { id: job.endpointId },
    });
    if (!endpoint?.isActive) return;
    const delivery = await this.deliverToEndpoint(
      endpoint,
      job.event,
      job.payload,
      attempt,
    );
    if (!delivery.success) {
      throw new Error(
        delivery.responseBody || `HTTP ${delivery.statusCode ?? 0}`,
      );
    }
  }

  private async deliverToEndpoint(
    endpoint: {
      id: string;
      url: string;
      secret: string;
      previousSecret?: string | null;
      previousSecretExpiresAt?: Date | null;
    },
    event: string,
    payload: Record<string, unknown>,
    attempts = 1,
  ) {
    const body = JSON.stringify({
      event,
      timestamp: new Date().toISOString(),
      data: payload,
    });
    const signature = signWebhookPayload(endpoint.secret, body);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-StorePilot-Event': event,
      'X-StorePilot-Signature': signature,
    };
    if (
      endpoint.previousSecret &&
      endpoint.previousSecretExpiresAt &&
      endpoint.previousSecretExpiresAt.getTime() > Date.now()
    ) {
      headers['X-StorePilot-Signature-Previous'] = signWebhookPayload(
        endpoint.previousSecret,
        body,
      );
    }
    let statusCode: number | null = null;
    let responseBody: string | null = null;
    let success = false;

    try {
      const response = await webhookCircuit(endpoint.url).run(
        () => postWebhook(endpoint.url, headers, body),
        (r) => r.statusCode >= 500,
      );
      statusCode = response.statusCode;
      success = statusCode >= 200 && statusCode < 300;
      responseBody = response.body;
    } catch (error) {
      responseBody =
        error instanceof Error ? error.message.slice(0, 500) : 'Network error';
    }

    return this.prisma.webhookDelivery.create({
      data: {
        webhookEndpointId: endpoint.id,
        event,
        payload: payload as Prisma.InputJsonValue,
        statusCode,
        responseBody,
        success,
        attempts,
      },
    });
  }
}

import { Injectable, OnModuleInit } from '@nestjs/common';
import { JobQueueService } from '../common/scale/job-queue.service';
import { EventsService } from '../events/events.service';
import type { Prisma } from '../generated/prisma/client';
import { WebhooksService } from '../webhooks/webhooks.service';
import { DEFAULT_MINIMUM } from './stock-levels';

const LOW_STOCK_JOB = 'stock.low';

interface LowStockJob extends Record<string, unknown> {
  storeId: string;
  branchId: string;
  productId: string;
  product: string;
  sku: string;
  quantity: number;
  minimum: number;
}

/**
 * Tells webhooks and open dashboards that a product just ran low. It goes
 * through the job queue, so nothing is sent for a change that is rolled back.
 */
@Injectable()
export class LowStockService implements OnModuleInit {
  constructor(
    private readonly jobQueue: JobQueueService,
    private readonly webhooks: WebhooksService,
    private readonly events: EventsService,
  ) {}

  onModuleInit() {
    this.jobQueue.register<LowStockJob>(LOW_STOCK_JOB, (job) =>
      this.announce(job),
    );
  }

  /**
   * Call it after stock went down in `tx`, with the units that each product
   * lost. Only a product that crosses its minimum counts, not one that was
   * already low.
   */
  async check(
    tx: Prisma.TransactionClient,
    branchId: string,
    removed: Iterable<readonly [productId: string, units: number]>,
  ) {
    const units = new Map([...removed].filter(([, count]) => count > 0));
    if (!units.size) return;
    const where = { branchId, productId: { in: [...units.keys()] } };
    const balances = await tx.inventoryStock.findMany({
      where: { ...where, product: { isActive: true, archivedAt: null } },
      select: {
        productId: true,
        quantity: true,
        product: { select: { name: true, sku: true, storeId: true } },
      },
    });
    const rules = new Map(
      (
        await tx.inventoryReorderRule.findMany({
          where,
          select: { productId: true, minimum: true },
        })
      ).map(({ productId, minimum }) => [productId, minimum]),
    );
    for (const { productId, quantity, product } of balances) {
      const minimum = rules.get(productId) ?? DEFAULT_MINIMUM;
      const before = quantity + units.get(productId)!;
      if (quantity > minimum || before <= minimum) continue;
      const job: LowStockJob = {
        storeId: product.storeId,
        branchId,
        productId,
        product: product.name,
        sku: product.sku,
        quantity,
        minimum,
      };
      await this.jobQueue.enqueue(
        LOW_STOCK_JOB,
        job,
        { name: `low-stock:${product.sku}` },
        tx,
      );
    }
  }

  private async announce({ storeId, ...payload }: LowStockJob) {
    await this.webhooks.dispatch(storeId, 'LOW_STOCK', payload);
    this.events.emit(storeId, 'LOW_STOCK', payload);
  }
}

import { mutation } from '../../common/mutation-receipt';
import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { recommend } from './affinity';
import { loyalty, expire } from './loyalty';
import { planCampaign } from './campaign';
import type { CampaignDto } from './market.dto';
import { PrismaService } from '../../prisma/prisma.service';
import { outcomes } from './outcome';
import { rfmDefaults } from '../../statistics/segments';
import { profile } from './profile';
import { readReport } from './reader';
import type { Options } from './report';

@Injectable()
export class CrmService {
  constructor(private readonly db: PrismaService) {}
  outcomes(storeId: string, offset: number, limit: number) {
    return this.db.$transaction((tx) => outcomes(tx, storeId, offset, limit), {
      isolationLevel: 'RepeatableRead',
    });
  }
  benefits(storeId: string, customerId: string) {
    return this.db.$transaction(
      async (tx) => {
        const summary = await loyalty(tx, storeId, customerId);
        const customer = await tx.customer.findFirstOrThrow({
          where: { id: customerId, storeId },
          select: { marketingOptIn: true },
        });
        const members = customer.marketingOptIn
          ? await tx.crmMember.findMany({
              where: {
                customerId,
                campaign: { storeId, endsAt: { gt: new Date() } },
                promoId: { not: null },
              },
              select: { promoId: true },
            })
          : [];
        const offers = await tx.promoCode.findMany({
          where: {
            storeId,
            personal: true,
            id: { in: members.flatMap((m) => (m.promoId ? [m.promoId] : [])) },
            usedCount: 0,
          },
          orderBy: { expiresAt: 'asc' },
          take: 10,
          select: { code: true, value: true, startsAt: true, expiresAt: true },
        });
        return {
          ...summary,
          ...customer,
          offers,
          ...(await recommend(tx, storeId, customerId)),
        };
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }
  expire(storeId: string, id: string, expected: number, actor: string) {
    return mutation(this.db, (tx) => expire(tx, storeId, id, expected, actor));
  }
  async consent(storeId: string, id: string, enabled: boolean) {
    const changed = await this.db.customer.updateMany({
      where: { storeId, id },
      data: { marketingOptIn: enabled, consentAt: new Date() },
    });
    if (!changed.count) throw new NotFoundException('Customer not found');
    return { enabled };
  }
  campaign(q: CampaignDto, save: boolean) {
    return mutation(this.db, (tx) => planCampaign(tx, q, save), {
      timeout: 15000,
    });
  }
  detail(q: { customerId: string; days?: number }, storeId: string) {
    return this.db.$transaction(
      (tx) => profile(tx, storeId, q.customerId, q.days ?? 90),
      { isolationLevel: 'RepeatableRead' },
    );
  }
  async save(q: Options, storeId: string) {
    const data = await this.report(q, storeId);
    const policy = [
      q.idle ?? rfmDefaults.idle,
      q.dormant ?? rfmDefaults.dormant,
      q.frequency ?? rfmDefaults.frequency,
      q.monetary ?? rfmDefaults.monetary,
    ].join('/');
    return this.db.customerSegmentSnapshot.createMany({
      data: data.items.map((row) => ({
        customerId: row.id,
        until: data.until,
        policy,
        path: row.path,
      })),
      skipDuplicates: true,
    });
  }

  report(q: Options, storeId: string) {
    if (
      (q.idle ?? rfmDefaults.idle) >= (q.dormant ?? rfmDefaults.dormant) ||
      !!q.cohort !== (q.column !== undefined)
    )
      throw new BadRequestException('Invalid thresholds or cohort selection');
    return this.db.$transaction((tx) => readReport(tx, storeId, q), {
      isolationLevel: 'RepeatableRead',
      timeout: 30000,
    });
  }
}

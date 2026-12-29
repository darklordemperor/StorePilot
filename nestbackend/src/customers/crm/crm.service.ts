import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { rfmDefaults } from '../../statistics/segments';
import { profile } from './profile';
import { readReport } from './reader';
import type { Options } from './report';

@Injectable()
export class CrmService {
  constructor(private readonly db: PrismaService) {}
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

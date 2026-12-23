import { Decimal } from '@prisma/client/runtime/client';
import { PointEntryType } from '../generated/prisma/enums';
import { planPointReversals } from './sale-points';

const entry = (type: PointEntryType, points: number, customerId = 'c-1') => ({
  customerId,
  type,
  points,
});
const { EARN, REDEEM, REVERSAL } = PointEntryType;

describe('Points returned by refunds', () => {
  it('returns spent points and takes back earned ones on a full reversal', () => {
    const entries = [entry(REDEEM, -50), entry(EARN, 5)];
    expect(planPointReversals(entries, new Decimal(0))).toEqual([
      { customerId: 'c-1', points: 50 },
      { customerId: 'c-1', points: -5 },
    ]);
  });

  it('settles exactly after several partial refunds and does nothing when repeated', () => {
    const entries = [entry(REDEEM, -25), entry(EARN, 7)];
    for (const keptShare of ['0.6667', '0.3333', '0', '0']) {
      for (const { points } of planPointReversals(
        entries,
        new Decimal(keptShare),
      )) {
        entries.push(entry(REVERSAL, points));
      }
    }
    expect(entries.reduce((sum, { points }) => sum + points, 0)).toBe(0);
    expect(planPointReversals(entries, new Decimal(0))).toEqual([]);
  });

  it('returns only the rest when a smaller draft gave points back', () => {
    const entries = [entry(REDEEM, -10), entry(REDEEM, 6)];
    expect(planPointReversals(entries, new Decimal('0.5'))).toEqual([
      { customerId: 'c-1', points: 2 },
    ]);
    expect(planPointReversals(entries, new Decimal(0))).toEqual([
      { customerId: 'c-1', points: 4 },
    ]);
  });

  it('keeps customers apart when the draft changed hands', () => {
    const entries = [entry(REDEEM, -10, 'c-1'), entry(EARN, 3, 'c-2')];
    expect(planPointReversals(entries, new Decimal(0))).toEqual([
      { customerId: 'c-1', points: 10 },
      { customerId: 'c-2', points: -3 },
    ]);
  });
});

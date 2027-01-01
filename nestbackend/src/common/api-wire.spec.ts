import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { Decimal } from '@prisma/client/runtime/client';
import { SalesOrderStatus } from '../generated/prisma/enums';
import { CreateSalesOrderItemDto } from '../sales-orders/dto/create-sales-order-item.dto';
import { SalesOrderReportQueryDto } from '../sales-orders/dto/sales-order-report-query.dto';

describe('API wire boundaries', () => {
  it.each(['0', '0.0001', '9999999999999999.9999'])(
    'preserves Decimal %s as text and nullable relations',
    (value) => {
      const row = {
        unitPrice: new Decimal(value),
        createdAt: new Date('2024-02-29T23:00:00-05:00'),
        customer: null,
        items: undefined,
      };
      expect(JSON.parse(JSON.stringify(row))).toStrictEqual({
        unitPrice: value,
        createdAt: '2024-03-01T04:00:00.000Z',
        customer: null,
      });
    },
  );

  it.each([
    ['0', true],
    ['0.0001', true],
    ['1.00001', false],
    ['-1', false],
  ] as const)('validates transformed unit price %s', (price, allowed) => {
    const dto = plainToInstance(CreateSalesOrderItemDto, {
      productId: '7fa2b735-3720-4dd2-b146-962de143a730',
      quantity: '1',
      unitPrice: price,
    });
    expect(dto.quantity).toBe(1);
    expect(validateSync(dto).length === 0).toBe(allowed);
  });

  it('accepts known statuses and calendar dates only', () => {
    const errors = (status: string, date = '2024-02-29') =>
      validateSync(
        plainToInstance(SalesOrderReportQueryDto, {
          status,
          startDate: date,
          endDate: date,
        }),
      );
    for (const value of Object.values(SalesOrderStatus))
      expect(errors(value)).toEqual([]);
    expect(errors('FUTURE')).toHaveLength(1);
    expect(errors('DRAFT', '2023-02-29')).toHaveLength(2);
    expect(errors('DRAFT', '2024-02-29T00:00:00Z')).toHaveLength(2);
  });
});

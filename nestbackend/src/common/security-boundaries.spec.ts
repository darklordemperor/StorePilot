import { randomUUID } from 'node:crypto';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { CreateInventoryStockDto } from '../inventory/dto/create-inventory-stock.dto';
import { CreateSalesOrderDto } from '../sales-orders/dto/create-sales-order.dto';
import { SalesOrderReportQueryDto } from '../sales-orders/dto/sales-order-report-query.dto';
import { CreatePurchaseOrderDto } from '../purchasing/dto/purchase-order.dto';
import { PaginationQueryDto } from './dto/pagination-query.dto';
import { PUBLIC_USER_SELECT } from './constants/prisma-selects';

const productId = randomUUID(),
  branchId = randomUUID();
const item = { productId, quantity: 1, unitPrice: 1.25 };
const sale = {
  orderNumber: 'a'.repeat(80),
  storeId: randomUUID(),
  branchId,
  items: [item],
};
const purchase = {
  orderNumber: 'PO',
  branchId,
  supplierId: randomUUID(),
  items: [{ productId, quantity: 2, unitCost: 2.25 }],
};
const report = { startDate: '2026-01-01', endDate: '2026-01-31' };
const cases: [new () => object, object, boolean][] = [
  [CreateSalesOrderDto, sale, true],
  [
    CreateSalesOrderDto,
    { ...sale, items: [{ ...item, unitPrice: 3.3333 }] },
    true,
  ],
  [CreateSalesOrderDto, { ...sale, items: undefined }, false],
  [CreateSalesOrderDto, { ...sale, items: [] }, false],
  [CreateSalesOrderDto, { ...sale, items: Array(101).fill(item) }, false],
  [CreateSalesOrderDto, { ...sale, orderNumber: ' ' }, false],
  [CreateSalesOrderDto, { ...sale, orderNumber: 'a'.repeat(81) }, false],
  [
    CreateSalesOrderDto,
    { ...sale, items: [{ ...item, unitPrice: 1.12501 }] },
    false,
  ],
  [CreateSalesOrderDto, { ...sale, items: [{ ...item, extra: true }] }, false],
  [CreatePurchaseOrderDto, purchase, true],
  [
    CreatePurchaseOrderDto,
    { ...purchase, items: [{ productId, quantity: 2, unitCost: 1.125 }] },
    false,
  ],
  [
    CreateInventoryStockDto,
    { productId, branchId, quantity: 2147483647 },
    true,
  ],
  [
    CreateInventoryStockDto,
    { productId, branchId, quantity: 2147483648 },
    false,
  ],
  [PaginationQueryDto, { limit: 100, offset: 0 }, true],
  [PaginationQueryDto, { limit: 101 }, false],
  [PaginationQueryDto, { page: 2147483647 }, false],
  [PaginationQueryDto, { search: 'a'.repeat(201) }, false],
  [SalesOrderReportQueryDto, { ...report, search: 'a'.repeat(200) }, true],
  [SalesOrderReportQueryDto, { ...report, search: 'a'.repeat(201) }, false],
  [SalesOrderReportQueryDto, { ...report, startDate: '2026-02-30' }, false],
];
it.each(cases)('validates DTO boundary %#', (dto, data, valid) => {
  const errors = validateSync(plainToInstance(dto, data), {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  expect(errors.length === 0).toBe(valid);
});
it('keeps credential fields out of every public user selection', () => {
  expect(Object.keys(PUBLIC_USER_SELECT).sort()).toEqual([
    'avatarUrl',
    'branchId',
    'createdAt',
    'email',
    'id',
    'isBanned',
    'name',
    'role',
    'storeId',
    'totpEnabled',
    'updatedAt',
  ]);
});

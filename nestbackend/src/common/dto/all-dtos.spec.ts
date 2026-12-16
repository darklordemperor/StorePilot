import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ChangePasswordDto } from '../../auth/dto/change-password.dto';
import { LoginDto } from '../../auth/dto/login.dto';
import { RefreshTokenDto } from '../../auth/dto/refresh-token.dto';
import { RegisterDto } from '../../auth/dto/register.dto';
import { CreateBranchDto } from '../../branches/dto/create-branch.dto';
import { UpdateBranchDto } from '../../branches/dto/update-branch.dto';
import {
  AddCashShiftMovementDto,
  CashShiftQueryDto,
  CloseCashShiftDto,
  OpenCashShiftDto,
} from '../../cash-shifts/dto/cash-shift.dto';
import { CreateCategoryDto } from '../../categories/dto/create-category.dto';
import { UpdateCategoryDto } from '../../categories/dto/update-category.dto';
import { AdjustCustomerPointsDto } from '../../customers/dto/adjust-customer-points.dto';
import { CreateCustomerDto } from '../../customers/dto/create-customer.dto';
import { UpdateCustomerDto } from '../../customers/dto/update-customer.dto';
import { CreateInventoryStockDto } from '../../inventory/dto/create-inventory-stock.dto';
import { SaveReorderRuleDto } from '../../inventory/dto/save-reorder-rule.dto';
import { UpdateInventoryStockDto } from '../../inventory/dto/update-inventory-stock.dto';
import { CreateProductDto } from '../../products/dto/create-product.dto';
import { ImportProductsDto } from '../../products/dto/import-products.dto';
import { UpdateProductDto } from '../../products/dto/update-product.dto';
import {
  CreatePromoCodeDto,
  PromoCodeQueryDto,
  UpdatePromoCodeDto,
  ValidatePromoCodeDto,
} from '../../promo-codes/dto/promo-code.dto';
import { CreateSalesOrderItemRecordDto } from '../../sales-order-items/dto/create-sales-order-item-record.dto';
import { UpdateSalesOrderItemDto } from '../../sales-order-items/dto/update-sales-order-item.dto';
import { CreateSalesOrderItemDto } from '../../sales-orders/dto/create-sales-order-item.dto';
import { CreateSalesOrderDto } from '../../sales-orders/dto/create-sales-order.dto';
import { CreateSalesRefundDto } from '../../sales-orders/dto/create-sales-refund.dto';
import { SalesOrderQueryDto } from '../../sales-orders/dto/sales-order-query.dto';
import { SalesOrderReportQueryDto } from '../../sales-orders/dto/sales-order-report-query.dto';
import { UpdateDraftItemsDto } from '../../sales-orders/dto/update-draft-items.dto';
import { UpdateSalesOrderDto } from '../../sales-orders/dto/update-sales-order.dto';
import { BranchPerformanceQueryDto } from '../../statistics/dto/branch-performance-query.dto';
import { StatisticsQueryDto } from '../../statistics/dto/statistics-query.dto';
import { CreateStockMovementDto } from '../../stock-movements/dto/create-stock-movement.dto';
import { UpdateStockMovementDto } from '../../stock-movements/dto/update-stock-movement.dto';
import { CreateStockTransferDto } from '../../stock-transfers/dto/create-stock-transfer.dto';
import { CreateStoreDto } from '../../stores/dto/create-store.dto';
import { UpdateStoreDto } from '../../stores/dto/update-store.dto';
import { CreateUserDto } from '../../users/dto/create-user.dto';
import { UpdateUserDto } from '../../users/dto/update-user.dto';
import {
  CashShiftMovementType,
  CashShiftStatus,
  PromoDiscountType,
  Role,
  SalesOrderStatus,
  StockMovementType,
} from '../../generated/prisma/enums';
import {
  CreateApiKeyDto,
  RotateApiKeyDto,
} from '../../api-keys/dto/api-key.dto';
import { TotpCodeDto } from '../../auth/dto/totp.dto';
import {
  UpdateProfileDto,
  UploadAvatarDto,
} from '../../auth/dto/update-profile.dto';
import { ImportCustomersDto } from '../../customers/dto/import-customers.dto';
import {
  PaginationQueryDto,
  resolvePaginationSkip,
} from './pagination-query.dto';

const UUID_1 = '11111111-1111-4111-8111-111111111111';
const UUID_2 = '22222222-2222-4222-8222-222222222222';
const UUID_3 = '33333333-3333-4333-8333-333333333333';

describe('DTO validation & transforms', () => {
  it('validates Store DTOs including ISO-4217 currency and IANA timezone', async () => {
    const valid = plainToInstance(CreateStoreDto, {
      name: 'Main Store',
      code: 'MAIN',
      currency: ' thb ',
      timezone: ' Asia/Bangkok ',
    });
    expect(valid.currency).toBe('THB');
    expect(valid.timezone).toBe('Asia/Bangkok');
    await expect(validate(valid)).resolves.toEqual([]);

    const invalid = plainToInstance(CreateStoreDto, {
      name: 'Main Store',
      currency: 'INVALID',
      timezone: 'Not/A_Zone',
    });
    const errors = await validate(invalid);
    expect(errors.map((e) => e.property).sort()).toEqual([
      'currency',
      'timezone',
    ]);

    const emptyTz = plainToInstance(UpdateStoreDto, { timezone: '' });
    const tzErrors = await validate(emptyTz);
    expect(tzErrors).toHaveLength(1);
  });

  it('validates Auth and User DTOs', async () => {
    await expect(
      validate(
        plainToInstance(LoginDto, {
          email: 'a@b.com',
          password: 'password123',
          totpCode: '123456',
        }),
      ),
    ).resolves.toEqual([]);
    await expect(
      validate(plainToInstance(TotpCodeDto, { code: '123456' })),
    ).resolves.toEqual([]);
    await expect(
      validate(
        plainToInstance(UpdateProfileDto, { name: 'Owner', avatarUrl: null }),
      ),
    ).resolves.toEqual([]);
    await expect(
      validate(
        plainToInstance(UploadAvatarDto, {
          dataUrl: 'https://cdn.example/a.png',
        }),
      ),
    ).resolves.toEqual([]);
    await expect(
      validate(
        plainToInstance(CreateApiKeyDto, {
          storeId: UUID_1,
          name: 'ERP Sync',
          scopes: ['orders:read'],
          expiresInDays: 90,
        }),
      ),
    ).resolves.toEqual([]);
    await expect(
      validate(plainToInstance(RotateApiKeyDto, { expiresInDays: 30 })),
    ).resolves.toEqual([]);
    await expect(
      validate(
        plainToInstance(ImportCustomersDto, {
          storeId: UUID_1,
          dryRun: true,
          rows: [
            { name: 'Alice', email: 'alice@example.com', phone: '0811111111' },
          ],
        }),
      ),
    ).resolves.toEqual([]);
    await expect(
      validate(
        plainToInstance(RegisterDto, {
          email: 'a@b.com',
          password: 'password123',
          name: 'Alice',
        }),
      ),
    ).resolves.toEqual([]);
    await expect(
      validate(plainToInstance(RefreshTokenDto, {})),
    ).resolves.toEqual([]);
    await expect(
      validate(
        plainToInstance(ChangePasswordDto, {
          currentPassword: 'oldpassword',
          newPassword: 'newpassword123',
        }),
      ),
    ).resolves.toEqual([]);
    await expect(
      validate(
        plainToInstance(CreateUserDto, {
          email: 'u@b.com',
          password: 'password123',
          role: Role.MANAGER,
          storeId: UUID_1,
          branchId: UUID_2,
        }),
      ),
    ).resolves.toEqual([]);
    await expect(
      validate(
        plainToInstance(UpdateUserDto, {
          name: 'Updated',
          isBanned: false,
          role: Role.STAFF,
        }),
      ),
    ).resolves.toEqual([]);
  });

  it('validates Catalog, Branch, Customer, Inventory, Movement, Transfer, Order & Stats DTOs', async () => {
    const validDtos = [
      plainToInstance(CreateBranchDto, { name: 'Central', storeId: UUID_1 }),
      plainToInstance(UpdateBranchDto, { name: 'Central 2' }),
      plainToInstance(CreateCategoryDto, { name: 'Drinks', storeId: UUID_1 }),
      plainToInstance(UpdateCategoryDto, { name: 'Hot Drinks' }),
      plainToInstance(CreateCustomerDto, { name: 'Alice', storeId: UUID_1 }),
      plainToInstance(UpdateCustomerDto, { phone: '0812345678' }),
      plainToInstance(CreateProductDto, {
        name: 'Latte',
        sku: 'LAT-1',
        price: 4.5,
        cost: 2.0,
        storeId: UUID_1,
      }),
      plainToInstance(UpdateProductDto, { price: 5.0, isActive: true }),
      plainToInstance(CreateInventoryStockDto, {
        productId: UUID_1,
        branchId: UUID_2,
        quantity: 10,
      }),
      plainToInstance(UpdateInventoryStockDto, { quantity: 15 }),
      plainToInstance(SaveReorderRuleDto, {
        productId: UUID_1,
        branchId: UUID_2,
        minimum: 5,
        target: 20,
      }),
      plainToInstance(CreateStockMovementDto, {
        type: StockMovementType.IN,
        quantity: 5,
        productId: UUID_1,
        branchId: UUID_2,
      }),
      plainToInstance(UpdateStockMovementDto, { note: 'Checked' }),
      plainToInstance(CreateStockTransferDto, {
        sourceBranchId: UUID_1,
        destinationBranchId: UUID_2,
        items: [{ productId: UUID_3, quantity: 2 }],
      }),
      plainToInstance(CreateSalesOrderItemDto, {
        productId: UUID_1,
        quantity: 2,
        unitPrice: 5.5,
      }),
      plainToInstance(CreateSalesOrderItemRecordDto, {
        salesOrderId: UUID_1,
        productId: UUID_2,
        quantity: 1,
      }),
      plainToInstance(UpdateSalesOrderItemDto, { quantity: 3 }),
      plainToInstance(CreateSalesOrderDto, {
        orderNumber: 'ORD-1',
        storeId: UUID_1,
        branchId: UUID_2,
        status: SalesOrderStatus.DRAFT,
        items: [{ productId: UUID_3, quantity: 1 }],
      }),
      plainToInstance(UpdateSalesOrderDto, {
        status: SalesOrderStatus.COMPLETED,
      }),
      plainToInstance(CreateSalesRefundDto, {
        refundId: UUID_1,
        items: [{ salesOrderItemId: UUID_2, quantity: 1 }],
      }),
      plainToInstance(UpdateDraftItemsDto, {
        updatedAt: '2026-12-06T00:00:00.000Z',
        items: [{ productId: UUID_1, quantity: 2 }],
      }),
      plainToInstance(SalesOrderQueryDto, {
        status: SalesOrderStatus.COMPLETED,
        page: '2',
        limit: '20',
      }),
      plainToInstance(SalesOrderReportQueryDto, {
        startDate: '2026-06-01',
        endDate: '2026-06-30',
        status: SalesOrderStatus.COMPLETED,
      }),
      plainToInstance(StatisticsQueryDto, {
        period: 'month',
        month: '6',
        year: '2026',
      }),
      plainToInstance(BranchPerformanceQueryDto, {
        startDate: '2026-06-01',
        endDate: '2026-06-30',
      }),
      plainToInstance(PaginationQueryDto, { offset: '5', limit: '10' }),
      plainToInstance(ImportProductsDto, {
        storeId: UUID_1,
        branchId: UUID_2,
        dryRun: true,
        rows: [
          {
            sku: 'SKU-1',
            name: 'Item',
            price: '12.50',
            cost: '6.00',
            categoryName: 'Coffee',
            openingStock: '5',
          },
        ],
      }),
      plainToInstance(CreatePromoCodeDto, {
        storeId: UUID_1,
        code: 'SAVE10',
        type: PromoDiscountType.PERCENTAGE,
        value: '10',
        minOrderAmount: '50',
        maxUses: '100',
      }),
      plainToInstance(UpdatePromoCodeDto, {
        value: '15',
        minOrderAmount: '25',
        maxUses: '50',
        isActive: false,
      }),
      plainToInstance(ValidatePromoCodeDto, {
        storeId: UUID_1,
        code: 'SAVE10',
        subtotal: '120',
      }),
      plainToInstance(PromoCodeQueryDto, { activeOnly: true }),
      plainToInstance(OpenCashShiftDto, {
        branchId: UUID_1,
        openingFloat: '1000',
        note: 'Morning',
      }),
      plainToInstance(CloseCashShiftDto, { countedCash: '1500.50' }),
      plainToInstance(CashShiftQueryDto, { status: CashShiftStatus.OPEN }),
      plainToInstance(AddCashShiftMovementDto, {
        type: CashShiftMovementType.SAFE_DROP,
        amount: '250',
        reason: 'Safe',
      }),
      plainToInstance(AdjustCustomerPointsDto, {
        points: '50',
        note: 'Bonus',
      }),
    ];

    for (const dto of validDtos) {
      await expect(validate(dto)).resolves.toEqual([]);
    }

    expect(resolvePaginationSkip({ offset: 10 })).toBe(10);
    expect(resolvePaginationSkip({ page: 3, limit: 20 })).toBe(40);
    expect(resolvePaginationSkip({})).toBeUndefined();
  });
});

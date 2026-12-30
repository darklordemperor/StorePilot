import 'dotenv/config';
import { InventoryDomainService } from '../src/inventory/inventory-domain.service';
import { PrismaPg } from '@prisma/adapter-pg';
import * as bcrypt from 'bcryptjs';
import { recordSaleActivity } from '../src/activity/record-activity';
import { PrismaClient } from '../src/generated/prisma/client';
import {
  CashShiftMovementType,
  CashShiftStatus,
  ExpenseCategory,
  PointEntryType,
  PromoDiscountType,
  Role,
  SalesOrderStatus,
  StockMovementType,
} from '../src/generated/prisma/enums';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error('DATABASE_URL is required to seed the database');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

async function main() {
  const demoPassword = process.env.STOREPILOT_DEMO_PASSWORD || 'password123';
  const passwordHash = await bcrypt.hash(demoPassword, 12);

  await prisma.domainEvent.deleteMany();
  await prisma.eventTotal.deleteMany();
  await prisma.mutationReceipt.deleteMany();
  await prisma.activityEvent.deleteMany();
  await prisma.dailyDigestLog.deleteMany();
  await prisma.dailyDigestConfig.deleteMany();
  await prisma.productPriceHistory.deleteMany();
  await prisma.currencyRate.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.businessStatistic.deleteMany();
  await prisma.webhookDelivery.deleteMany();
  await prisma.webhookEndpoint.deleteMany();
  await prisma.giftCardTransaction.deleteMany();
  await prisma.giftCard.deleteMany();
  await prisma.cashShiftMovement.deleteMany();
  await prisma.cashShift.deleteMany();
  await prisma.expense.deleteMany();
  await prisma.customerPointEntry.deleteMany();
  await prisma.stockMovement.deleteMany();
  await prisma.salesRefund.deleteMany();
  await prisma.stockCount.deleteMany();
  await prisma.purchaseOrder.deleteMany();
  await prisma.supplier.deleteMany();
  await prisma.stockTransfer.deleteMany();
  await prisma.salesOrderPayment.deleteMany();
  await prisma.salesOrderItem.deleteMany();
  await prisma.salesOrder.deleteMany();
  await prisma.promoCode.deleteMany();
  await prisma.productBundleItem.deleteMany();
  await prisma.inventoryStock.deleteMany();
  await prisma.inventoryReorderRule.deleteMany();
  await prisma.customerSegment.deleteMany();
  await prisma.customer.deleteMany();
  await prisma.product.deleteMany();
  await prisma.category.deleteMany();
  await prisma.user.deleteMany();
  await prisma.branch.deleteMany();
  await prisma.store.deleteMany();

  const store = await prisma.store.create({
    data: {
      name: 'StorePilot Retail Group',
      code: 'SPRG',
      description: 'Demo retail business for the StorePilot portfolio project.',
      currency: 'USD',
      timezone: 'Asia/Bangkok',
    },
  });

  const central = await prisma.branch.create({
    data: {
      name: 'Central Market',
      code: 'CTR',
      address: '12 Market Street, Bangkok',
      storeId: store.id,
    },
  });

  const riverside = await prisma.branch.create({
    data: {
      name: 'Riverside',
      code: 'RIV',
      address: '88 River Road, Bangkok',
      storeId: store.id,
    },
  });

  const [owner, manager, staff] = await Promise.all([
    prisma.user.create({
      data: {
        email: 'owner@storepilot.local',
        passwordHash,
        name: 'Store Owner',
        role: Role.OWNER,
        storeId: store.id,
      },
    }),
    prisma.user.create({
      data: {
        email: 'manager@storepilot.local',
        passwordHash,
        name: 'Maya Manager',
        role: Role.MANAGER,
        storeId: store.id,
        branchId: central.id,
      },
    }),
    prisma.user.create({
      data: {
        email: 'staff@storepilot.local',
        passwordHash,
        name: 'Sam Staff',
        role: Role.STAFF,
        storeId: store.id,
        branchId: riverside.id,
      },
    }),
  ]);

  const beverages = await prisma.category.create({
    data: {
      name: 'Beverages',
      description: 'Coffee, tea, and ready-to-drink products.',
      storeId: store.id,
    },
  });

  const bakery = await prisma.category.create({
    data: {
      name: 'Bakery',
      description: 'Fresh bakery and pastry items.',
      storeId: store.id,
    },
  });

  const coldBrew = await prisma.product.create({
    data: {
      name: 'Cold Brew Coffee',
      sku: 'CB-001',
      description: 'House cold brew bottle.',
      price: 4.5,
      cost: 2.1,
      storeId: store.id,
      categoryId: beverages.id,
    },
  });

  const croissant = await prisma.product.create({
    data: {
      name: 'Croissant Butter',
      sku: 'CR-012',
      description: 'Classic butter croissant.',
      price: 3.25,
      cost: 1.4,
      storeId: store.id,
      categoryId: bakery.id,
    },
  });

  const jasmineTea = await prisma.product.create({
    data: {
      name: 'Jasmine Tea Tin',
      sku: 'TE-044',
      description: 'Loose-leaf jasmine tea.',
      price: 6.4,
      cost: 3.2,
      storeId: store.id,
      categoryId: beverages.id,
    },
  });

  const lina = await prisma.customer.create({
    data: {
      name: 'Lina Wholesale',
      email: 'orders@lina.example',
      phone: '+66 80 222 1400',
      address: '18 Supply Lane, Bangkok',
      storeId: store.id,
    },
  });

  const riverCafe = await prisma.customer.create({
    data: {
      name: 'River Cafe',
      email: 'buyer@river.example',
      phone: '+66 81 555 9801',
      address: '44 Riverside Walk, Bangkok',
      storeId: store.id,
    },
  });

  const order = await prisma.salesOrder.create({
    data: {
      orderNumber: 'SO-1001',
      receiptToken: 'demo_so1001_receipt_token',
      status: SalesOrderStatus.COMPLETED,
      completedAt: new Date(),
      subtotal: 33.75,
      totalAmount: 33.75,
      storeId: store.id,
      branchId: central.id,
      customerId: lina.id,
      userId: manager.id,
      items: {
        create: [
          {
            productId: coldBrew.id,
            quantity: 5,
            unitPrice: 4.5,
            lineTotal: 22.5,
          },
          {
            productId: croissant.id,
            quantity: 3,
            unitPrice: 3.75,
            lineTotal: 11.25,
          },
        ],
      },
    },
  });

  const draft = await prisma.salesOrder.create({
    data: {
      orderNumber: 'SO-1002',
      receiptToken: 'demo_so1002_receipt_token',
      status: SalesOrderStatus.DRAFT,
      subtotal: 12.8,
      totalAmount: 12.8,
      storeId: store.id,
      branchId: riverside.id,
      customerId: riverCafe.id,
      userId: staff.id,
      items: {
        create: [
          {
            productId: jasmineTea.id,
            quantity: 2,
            unitPrice: 6.4,
            lineTotal: 12.8,
          },
        ],
      },
    },
  });
  await recordSaleActivity(prisma, 'SALE_COMPLETED', manager.id, order, order.createdAt);
  await recordSaleActivity(prisma, 'SALE_CREATED', staff.id, draft, draft.createdAt);

  // Rebuild the opening ledger and both sold lines together. Demo balances stay unchanged.
  const inventory = new InventoryDomainService();
  await prisma.$transaction(async (tx) => {
    for (const opening of [
      { productId: coldBrew.id, branchId: central.id, quantity: 59 },
      { productId: coldBrew.id, branchId: riverside.id, quantity: 36 },
      { productId: croissant.id, branchId: central.id, quantity: 25 },
      { productId: croissant.id, branchId: riverside.id, quantity: 18 },
      { productId: jasmineTea.id, branchId: central.id, quantity: 41 },
    ]) {
      await inventory.recordMovement(tx, {
        ...opening,
        type: StockMovementType.IN,
        note: 'Opening stock replenishment',
        userId: owner.id,
      });
    }
    await inventory.deductStockBatch(
      tx,
      [
        { productId: coldBrew.id, quantity: 5 },
        { productId: croissant.id, quantity: 3 },
      ],
      central.id,
      order.id,
      manager.id,
      'Seed sale SO-1001',
    );
  });

  await prisma.promoCode.createMany({
    data: [
      {
        storeId: store.id,
        code: 'WELCOME10',
        description: '10% welcome discount on orders of $20 or more',
        type: PromoDiscountType.PERCENTAGE,
        value: 10,
        minOrderAmount: 20,
        maxUses: 100,
        isActive: true,
      },
      {
        storeId: store.id,
        code: 'SAVE5',
        description: '$5 off orders of $30 or more',
        type: PromoDiscountType.FIXED,
        value: 5,
        minOrderAmount: 30,
        isActive: true,
      },
    ],
  });

  await prisma.customerPointEntry.create({
    data: {
      customerId: lina.id,
      salesOrderId: order.id,
      type: PointEntryType.EARN,
      points: 33,
      note: 'Earned from seed order SO-1001',
    },
  });

  const shiftOpenedAt = new Date(Date.now() - 8 * 60 * 60 * 1000);
  // SO-1001 was just completed. Include it in the drawer that reports its cash.
  const shiftClosedAt = new Date();
  await prisma.cashShift.create({
    data: {
      branchId: central.id,
      status: CashShiftStatus.CLOSED,
      openingFloat: 200,
      expectedCash: 183.75,
      countedCash: 183.75,
      variance: 0,
      note: 'Seeded closed morning shift',
      openedById: manager.id,
      closedById: manager.id,
      openedAt: shiftOpenedAt,
      closedAt: shiftClosedAt,
      movements: {
        create: [
          {
            type: CashShiftMovementType.SAFE_DROP,
            amount: 50,
            reason: 'Mid-day safe drop',
            createdAt: shiftClosedAt,
            userId: manager.id,
          },
        ],
      },
    },
  });

  await prisma.expense.createMany({
    data: [
      {
        storeId: store.id,
        branchId: central.id,
        category: ExpenseCategory.RENT,
        amount: 1200,
        description: 'Monthly storefront lease - Central Market',
        recordedById: owner.id,
      },
      {
        storeId: store.id,
        branchId: riverside.id,
        category: ExpenseCategory.UTILITIES,
        amount: 185.5,
        description: 'Electricity and water utilities - Riverside',
        recordedById: manager.id,
      },
    ],
  });

  await prisma.currencyRate.createMany({
    data: [
      { baseCurrency: 'USD', quoteCurrency: 'THB', rate: 34.5 },
      { baseCurrency: 'THB', quoteCurrency: 'USD', rate: 0.028986 },
      { baseCurrency: 'USD', quoteCurrency: 'EUR', rate: 0.92 },
      { baseCurrency: 'EUR', quoteCurrency: 'USD', rate: 1.086957 },
    ],
  });

  await prisma.businessStatistic.createMany({
    data: createStatisticSeedData().map((day) => ({
      ...day,
      storeId: store.id,
    })),
  });

  console.log('Seed complete. Demo accounts are ready.');
  console.log('owner@storepilot.local');
  console.log('manager@storepilot.local');
  console.log('staff@storepilot.local');
}

function createStatisticSeedData() {
  const rows: Array<{
    date: Date;
    revenue: number;
    orderCount: number;
    unitsSold: number;
    productBuyCount: number;
    productReturnCount: number;
    customerCount: number;
  }> = [];
  const end = new Date();
  const start = new Date(Date.UTC(end.getUTCFullYear() - 1, 0, 1));
  const current = new Date(start);

  while (current <= end) {
    const dayIndex = Math.floor(
      (current.getTime() - start.getTime()) / 86_400_000,
    );
    const month = current.getUTCMonth();
    const dayOfWeek = current.getUTCDay();
    const dayOfMonth = current.getUTCDate();
    const seasonal = 1 + Math.sin((month / 12) * Math.PI * 2) * 0.32;
    const weekendBoost = dayOfWeek === 0 || dayOfWeek === 6 ? 1.45 : 0.92;
    const growth = 0.88 + dayIndex / 850;
    const wave = 1 + Math.sin(dayIndex / 5) * 0.22 + Math.cos(dayIndex / 17) * 0.16;
    const paydayBoost = dayOfMonth >= 25 || dayOfMonth <= 3 ? 1.28 : 1;
    const campaignBoost =
      (month === 10 && dayOfMonth >= 11 && dayOfMonth <= 15) ||
      (month === 11 && dayOfMonth >= 20) ||
      (month === 3 && dayOfMonth >= 10 && dayOfMonth <= 18)
        ? 1.65
        : 1;
    const slowDayDip = dayOfWeek === 2 ? 0.72 : 1;
    const stockoutDip = dayIndex % 47 >= 0 && dayIndex % 47 <= 2 ? 0.58 : 1;
    const orderCount = Math.round(
      (14 + (dayIndex % 19) + month * 2.4) *
        seasonal *
        weekendBoost *
        paydayBoost *
        campaignBoost *
        slowDayDip *
        stockoutDip,
    );
    const unitsSold = Math.round(orderCount * (1.7 + (dayIndex % 7) * 0.34));
    const revenue = Number(
      (unitsSold * (4.7 + month * 0.24) * growth * wave).toFixed(2),
    );

    rows.push({
      date: new Date(current),
      revenue,
      orderCount,
      unitsSold,
      productBuyCount: Math.round(unitsSold * 0.62),
      productReturnCount: Math.max(0, Math.round(orderCount * 0.04)),
      customerCount: Math.round(8 + orderCount * 0.42 + (dayIndex % 7)),
    });

    current.setUTCDate(current.getUTCDate() + 1);
  }

  return rows;
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

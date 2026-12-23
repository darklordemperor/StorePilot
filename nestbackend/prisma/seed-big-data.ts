import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import * as bcrypt from 'bcryptjs';
import { PrismaClient } from '../src/generated/prisma/client';
import {
  ActivityAction,
  CashShiftMovementType,
  CashShiftStatus,
  ExpenseCategory,
  GiftCardTransactionType,
  PaymentMethod,
  PointEntryType,
  PromoDiscountType,
  PurchaseOrderStatus,
  Role,
  SalesOrderStatus,
  StockCountStatus,
  StockMovementType,
  StockTransferStatus,
} from '../src/generated/prisma/enums';

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  throw new Error('DATABASE_URL is required to seed the database');
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

// Deterministic PRNG (Mulberry32) so big-data runs are reproducible.
function createRng(seed = 20261216) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

const YEAR_START_MS = Date.UTC(2026, 0, 1, 2, 0, 0);
const YEAR_END_MS = Date.UTC(2026, 11, 16, 8, 0, 0);

function dateIn2026(fraction: number, hourOffset = 0): Date {
  const clamped = Math.min(1, Math.max(0, fraction));
  const ms =
    YEAR_START_MS +
    Math.floor(clamped * (YEAR_END_MS - YEAR_START_MS)) +
    hourOffset * 3_600_000;
  return new Date(Math.min(ms, YEAR_END_MS));
}

async function clearDatabase() {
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
}

async function main() {
  const rng = createRng(20261216);
  const intBetween = (min: number, max: number) =>
    min + Math.floor(rng() * (max - min + 1));

  const demoPassword = process.env.STOREPILOT_DEMO_PASSWORD || 'password123';
  const passwordHash = await bcrypt.hash(demoPassword, 10);

  console.log('Clearing existing records...');
  await clearDatabase();

  // 1. Stores & Branches
  const storePrimary = await prisma.store.create({
    data: {
      name: 'StorePilot Retail Group',
      code: 'SPRG',
      description: 'Flagship multi-branch retail operations in Bangkok.',
      currency: 'USD',
      timezone: 'Asia/Bangkok',
    },
  });

  const storeSecondary = await prisma.store.create({
    data: {
      name: 'StorePilot Bangkok Express',
      code: 'SPBX',
      description: 'High-volume grab-and-go urban kiosks.',
      currency: 'THB',
      timezone: 'Asia/Bangkok',
    },
  });

  const [central, riverside, sukhumvit, ari] = await Promise.all([
    prisma.branch.create({
      data: {
        name: 'Central Market',
        code: 'CTR',
        address: '12 Market Street, Bangkok',
        storeId: storePrimary.id,
      },
    }),
    prisma.branch.create({
      data: {
        name: 'Riverside',
        code: 'RIV',
        address: '88 River Road, Bangkok',
        storeId: storePrimary.id,
      },
    }),
    prisma.branch.create({
      data: {
        name: 'Sukhumvit Flagship',
        code: 'SKV',
        address: '245 Sukhumvit Rd, Bangkok',
        storeId: storePrimary.id,
      },
    }),
    prisma.branch.create({
      data: {
        name: 'Ari Station Kiosk',
        code: 'ARI',
        address: '7 Phahonyothin Rd, Bangkok',
        storeId: storeSecondary.id,
      },
    }),
  ]);
  const primaryBranches = [central, riverside, sukhumvit];
  const allBranches = [central, riverside, sukhumvit, ari];

  // 2. Users (preserving standard demo logins + extra staff for leaderboard)
  const [owner, manager, staff, cashierA, cashierB, managerB] =
    await Promise.all([
      prisma.user.create({
        data: {
          email: 'owner@storepilot.local',
          passwordHash,
          name: 'Store Owner',
          role: Role.OWNER,
          storeId: storePrimary.id,
        },
      }),
      prisma.user.create({
        data: {
          email: 'manager@storepilot.local',
          passwordHash,
          name: 'Maya Manager',
          role: Role.MANAGER,
          storeId: storePrimary.id,
          branchId: central.id,
        },
      }),
      prisma.user.create({
        data: {
          email: 'staff@storepilot.local',
          passwordHash,
          name: 'Sam Staff',
          role: Role.STAFF,
          storeId: storePrimary.id,
          branchId: riverside.id,
        },
      }),
      prisma.user.create({
        data: {
          email: 'nina.cashier@storepilot.local',
          passwordHash,
          name: 'Nina Cashier',
          role: Role.STAFF,
          storeId: storePrimary.id,
          branchId: sukhumvit.id,
        },
      }),
      prisma.user.create({
        data: {
          email: 'krit.barista@storepilot.local',
          passwordHash,
          name: 'Krit Barista',
          role: Role.STAFF,
          storeId: storePrimary.id,
          branchId: central.id,
        },
      }),
      prisma.user.create({
        data: {
          email: 'express.manager@storepilot.local',
          passwordHash,
          name: 'Ploy Express Manager',
          role: Role.MANAGER,
          storeId: storeSecondary.id,
          branchId: ari.id,
        },
      }),
    ]);
  const primaryActors = [owner, manager, staff, cashierA, cashierB];

  // 3. Suppliers
  const supplierDefs = [
    ['Chiang Mai Roasters Co.', 'orders@cmroasters.example', '+66 53 111 2201', 3],
    ['Siam Artisanal Bakery', 'supply@siambakery.example', '+66 2 440 8821', 2],
    ['Mekong Tea Estates', 'wholesale@mekongtea.example', '+66 53 882 1190', 5],
    ['Pacific Dairy Direct', 'sales@pacificdairy.example', '+66 2 773 4100', 2],
    ['Bangkok Packaging Pro', 'orders@bkkpack.example', '+66 2 901 6612', 4],
    ['Khao Yai Organic Farms', 'farm@khaoyaiorganic.example', '+66 44 218 900', 3],
    ['Metro Snack Distributors', 'b2b@metrosnack.example', '+66 2 512 3309', 4],
    ['Urban Brew Gear Ltd.', 'gear@urbanbrew.example', '+66 2 622 7741', 7],
  ] as const;

  const suppliers = await Promise.all(
    supplierDefs.map(([name, email, phone, leadTimeDays], index) =>
      prisma.supplier.create({
        data: {
          storeId: index < 6 ? storePrimary.id : storeSecondary.id,
          name,
          email,
          phone,
          leadTimeDays,
        },
      }),
    ),
  );
  const primarySuppliers = suppliers.slice(0, 6);

  // 4. Categories & 40 Products
  const categoryDefs = [
    ['Beverages', 'Coffee, tea, and ready-to-drink bottles.'],
    ['Bakery', 'Fresh croissants, cakes, and artisan bread.'],
    ['Coffee Beans', 'Single-origin roasted beans and blends.'],
    ['Snacks', 'Healthy bars, chips, and cookies.'],
    ['Merchandise', 'Tumblers, mugs, and brewing accessories.'],
    ['Pantry', 'Syrups, honey, and specialty spreads.'],
  ] as const;

  const categories = await Promise.all(
    categoryDefs.map(([name, description]) =>
      prisma.category.create({
        data: { name, description, storeId: storePrimary.id },
      }),
    ),
  );
  const expressCategory = await prisma.category.create({
    data: {
      name: 'Grab & Go',
      description: 'Fast urban snacks and drinks.',
      storeId: storeSecondary.id,
    },
  });

  const productNames = [
    ['Cold Brew Coffee', 'CB-001', 4.5, 2.1, 0],
    ['Croissant Butter', 'CR-012', 3.25, 1.4, 1],
    ['Jasmine Tea Tin', 'TE-044', 6.4, 3.2, 0],
    ['Iced Matcha Latte', 'MC-004', 5.2, 2.3, 0],
    ['Yuzu Espresso Tonic', 'YZ-005', 5.75, 2.5, 0],
    ['Thai Milk Tea Bottle', 'TM-006', 3.9, 1.6, 0],
    ['Oat Flat White', 'OF-007', 4.8, 2.05, 0],
    ['Sparkling Hibiscus Tea', 'HB-008', 4.1, 1.7, 0],
    ['Almond Croissant', 'AC-009', 4.2, 1.85, 1],
    ['Pain au Chocolat', 'PC-010', 3.95, 1.7, 1],
    ['Cinnamon Brioche Roll', 'BR-011', 4.1, 1.65, 1],
    ['Matcha Cheesecake Slice', 'MK-012', 5.9, 2.7, 1],
    ['Sourdough Country Loaf', 'SD-013', 6.8, 2.9, 1],
    ['Banana Walnut Muffin', 'BM-014', 3.4, 1.35, 1],
    ['Chiang Mai Single Origin 250g', 'BN-015', 14.5, 7.2, 2],
    ['House Espresso Blend 500g', 'BN-016', 24.0, 11.8, 2],
    ['Decaf Swiss Water 250g', 'BN-017', 15.8, 8.1, 2],
    ['Ethiopian Guji Light Roast', 'BN-018', 18.5, 9.4, 2],
    ['Drip Coffee Assortment (10pk)', 'BN-019', 12.9, 5.8, 2],
    ['Dark Chocolate Sea Salt Cookie', 'SN-020', 2.8, 1.1, 3],
    ['Granola Honey Crunch Pack', 'SN-021', 4.6, 2.0, 3],
    ['Roasted Macadamia Tin', 'SN-022', 8.9, 4.4, 3],
    ['Dried Mango Chili Bites', 'SN-023', 3.75, 1.5, 3],
    ['Protein Espresso Bar', 'SN-024', 3.5, 1.45, 3],
    ['Matcha Shortbread Box', 'SN-025', 7.2, 3.3, 3],
    ['Insulated Steel Tumbler 16oz', 'MR-026', 26.0, 11.5, 4],
    ['Ceramic Pour-Over Dripper', 'MR-027', 22.5, 9.8, 4],
    ['StorePilot Canvas Tote', 'MR-028', 14.0, 5.2, 4],
    ['Double-Wall Glass Mug', 'MR-029', 16.5, 6.9, 4],
    ['Paper Coffee Filters (100ct)', 'MR-030', 6.2, 2.4, 4],
    ['Organic Wildflower Honey 300g', 'PN-031', 11.4, 5.1, 5],
    ['House Vanilla Bean Syrup', 'PN-032', 9.5, 3.8, 5],
    ['Salted Caramel Drizzle Jar', 'PN-033', 8.75, 3.6, 5],
    ['Ceremonial Matcha Tin 50g', 'PN-034', 19.5, 9.9, 5],
    ['Artisan Hazelnut Spread', 'PN-035', 10.2, 4.7, 5],
    ['Cold Brew Concentrate 1L', 'CB-036', 16.0, 7.1, 0],
  ] as const;

  const primaryProducts = await Promise.all(
    productNames.map(([name, sku, price, cost, catIdx], idx) =>
      prisma.product.create({
        data: {
          name,
          sku,
          barcode: `8850100${String(idx + 1).padStart(5, '0')}`,
          description: `${name} — stocked across StorePilot branches.`,
          price,
          cost,
          storeId: storePrimary.id,
          categoryId: categories[catIdx].id,
          preferredSupplierId: primarySuppliers[idx % primarySuppliers.length].id,
        },
      }),
    ),
  );

  const expressProducts = await Promise.all(
    [
      ['Express Iced Americano', 'EX-001', 95, 38],
      ['Express Thai Tea', 'EX-002', 85, 32],
      ['Express Ham Cheese Sandwich', 'EX-003', 110, 48],
      ['Express Butter Croissant', 'EX-004', 90, 36],
    ].map(([name, sku, price, cost], idx) =>
      prisma.product.create({
        data: {
          name: name as string,
          sku: sku as string,
          barcode: `8850200${String(idx + 1).padStart(5, '0')}`,
          description: `${name} — Express kiosk item.`,
          price: price as number,
          cost: cost as number,
          storeId: storeSecondary.id,
          categoryId: expressCategory.id,
          preferredSupplierId: suppliers[6 + (idx % 2)].id,
        },
      }),
    ),
  );

  // 5. Inventory Stock (112 rows) & Reorder Rules (24 rows)
  const inventoryRows: Array<{
    productId: string;
    branchId: string;
    quantity: number;
  }> = [];

  primaryProducts.forEach((product, pIdx) => {
    primaryBranches.forEach((branch, bIdx) => {
      // Intentionally make a few SKUs low stock so alerts & low-stock queue populate
      const isLow = (pIdx + bIdx) % 11 === 0;
      const qty = isLow ? intBetween(2, 8) : intBetween(18, 95);
      inventoryRows.push({
        productId: product.id,
        branchId: branch.id,
        quantity: qty,
      });
    });
  });

  expressProducts.forEach((product) => {
    inventoryRows.push({
      productId: product.id,
      branchId: ari.id,
      quantity: intBetween(20, 80),
    });
  });

  await prisma.inventoryStock.createMany({ data: inventoryRows });

  const reorderRules = primaryProducts.slice(0, 12).flatMap((product, idx) => [
    {
      productId: product.id,
      branchId: central.id,
      minimum: 12 + (idx % 5),
      target: 45 + (idx % 4) * 5,
    },
    {
      productId: product.id,
      branchId: riverside.id,
      minimum: 10 + (idx % 4),
      target: 35 + (idx % 3) * 5,
    },
  ]);
  await prisma.inventoryReorderRule.createMany({ data: reorderRules });

  // 6. Customers (80) & Customer Segments (4)
  const firstNames = [
    'Lina', 'Niran', 'Somchai', 'Ploy', 'Kanya', 'Arthit', 'Suda', 'Pim',
    'Chai', 'Mek', 'Araya', 'Tawin', 'Nattapong', 'Fern', 'Korn', 'Mint',
    'Bank', 'Beam', 'Prae', 'Tan',
  ];
  const orgSuffixes = [
    'Cafe', 'Wholesale', 'Bistro', 'Studio', 'Co-Working', 'Bakery',
    'Roastery', 'Market', 'Hotel', 'Kitchen',
  ];

  const customers = await Promise.all(
    Array.from({ length: 80 }, (_, idx) => {
      const isSecondary = idx >= 70;
      const fname = firstNames[idx % firstNames.length];
      const suffix = orgSuffixes[Math.floor(idx / 8) % orgSuffixes.length];
      const label =
        idx === 0
          ? 'Lina Wholesale'
          : idx === 1
            ? 'River Cafe'
            : `${fname} ${suffix} #${idx + 1}`;
      return prisma.customer.create({
        data: {
          name: label,
          email: `customer${idx + 1}@storepilot.example`,
          phone: `+66 8${idx % 10} ${String(100 + idx).padStart(3, '0')} ${String(1000 + idx * 7).slice(-4)}`,
          address: `${10 + idx} Bangkok Retail District`,
          storeId: isSecondary ? storeSecondary.id : storePrimary.id,
          createdAt: dateIn2026(idx / 85),
        },
      });
    }),
  );
  const primaryCustomers = customers.slice(0, 70);
  const expressCustomers = customers.slice(70);

  await prisma.customerSegment.createMany({
    data: [
      { storeId: storePrimary.id, name: 'VIP Accounts', minimumPurchases: 4, minimumNetSpend: 120 },
      { storeId: storePrimary.id, name: 'Repeat Buyers', minimumPurchases: 2, minimumNetSpend: 40 },
      { storeId: storePrimary.id, name: 'High Basket', minimumPurchases: 1, minimumNetSpend: 60 },
      { storeId: storeSecondary.id, name: 'Express Regulars', minimumPurchases: 2, minimumNetSpend: 500 },
    ],
  });

  // 7. Sales Orders (220 across all of 2026) + Items + Payments + Loyalty Points
  const paymentMethods: PaymentMethod[] = [
    PaymentMethod.CASH,
    PaymentMethod.CARD,
    PaymentMethod.QR,
    PaymentMethod.TRANSFER,
  ];
  const stockMovementRows: Array<{
    type: StockMovementType;
    quantity: number;
    note: string;
    productId: string;
    branchId: string;
    salesOrderId?: string;
    userId: string;
    createdAt: Date;
  }> = [];
  const activityRows: Array<{
    action: ActivityAction;
    subjectId: string;
    subjectLabel: string;
    actorId: string;
    actorName: string;
    storeId: string;
    branchId?: string;
    amount?: number;
    quantity?: number;
    note?: string;
    createdAt: Date;
  }> = [];
  const pointRows: Array<{
    customerId: string;
    salesOrderId: string;
    type: PointEntryType;
    points: number;
    note: string;
    createdAt: Date;
  }> = [];

  let totalSalesOrderItems = 0;
  let totalSalesPayments = 0;

  for (let i = 0; i < 220; i += 1) {
    const isExpress = i >= 195;
    const store = isExpress ? storeSecondary : storePrimary;
    const branch = isExpress ? ari : primaryBranches[i % primaryBranches.length];
    const catalog = isExpress ? expressProducts : primaryProducts;
    const customer = isExpress
      ? expressCustomers[i % expressCustomers.length]
      : primaryCustomers[i % primaryCustomers.length];
    const actor = isExpress ? managerB : primaryActors[i % primaryActors.length];
    const createdAt = dateIn2026(i / 220, intBetween(1, 10));

    const statusRoll = i % 20;
    const status =
      statusRoll === 19
        ? SalesOrderStatus.DRAFT
        : statusRoll === 18
          ? SalesOrderStatus.CANCELLED
          : statusRoll === 17
            ? SalesOrderStatus.REFUNDED
            : SalesOrderStatus.COMPLETED;

    const lineCount = intBetween(1, 3);
    const chosenProducts = new Set<number>();
    const itemsData: Array<{
      productId: string;
      quantity: number;
      unitPrice: number;
      unitCost: number;
      lineTotal: number;
    }> = [];

    for (let l = 0; l < lineCount; l += 1) {
      let pIndex = (i * 3 + l * 7) % catalog.length;
      while (chosenProducts.has(pIndex)) {
        pIndex = (pIndex + 1) % catalog.length;
      }
      chosenProducts.add(pIndex);
      const prod = catalog[pIndex];
      const qty = intBetween(1, 5);
      const unitPrice = Number(prod.price);
      const unitCost = Number(prod.cost);
      itemsData.push({
        productId: prod.id,
        quantity: qty,
        unitPrice,
        unitCost,
        lineTotal: roundMoney(unitPrice * qty),
      });
    }

    const subtotal = roundMoney(
      itemsData.reduce((sum, line) => sum + line.lineTotal, 0),
    );
    const discountAmount = i % 5 === 0 ? roundMoney(subtotal * 0.1) : 0;
    const taxRate = 7;
    const taxable = Math.max(0, subtotal - discountAmount);
    const taxAmount = roundMoney((taxable * taxRate) / 100);
    const totalAmount = roundMoney(taxable + taxAmount);
    const primaryMethod = paymentMethods[i % paymentMethods.length];
    const isSplit = status === SalesOrderStatus.COMPLETED && i % 9 === 0;
    const orderNumber = `SO-${20260001 + i}`;

    const paymentsData =
      status === SalesOrderStatus.COMPLETED || status === SalesOrderStatus.REFUNDED
        ? isSplit
          ? [
              { method: PaymentMethod.CASH, amount: roundMoney(totalAmount * 0.5) },
              {
                method: PaymentMethod.QR,
                amount: roundMoney(totalAmount - roundMoney(totalAmount * 0.5)),
              },
            ]
          : [{ method: primaryMethod, amount: totalAmount }]
        : [];

    const createdOrder = await prisma.salesOrder.create({
      data: {
        orderNumber,
        receiptToken: `rcpt_${orderNumber.toLowerCase()}`,
        status,
        completedAt:
          status === SalesOrderStatus.COMPLETED || status === SalesOrderStatus.REFUNDED
            ? createdAt
            : undefined,
        cancelledAt: status === SalesOrderStatus.CANCELLED ? createdAt : undefined,
        subtotal,
        discountAmount,
        taxAmount,
        totalAmount,
        paymentMethod: primaryMethod,
        storeId: store.id,
        branchId: branch.id,
        customerId: customer.id,
        userId: actor.id,
        createdAt,
        updatedAt: createdAt,
        items: { create: itemsData },
        payments: paymentsData.length ? { create: paymentsData } : undefined,
      },
    });

    totalSalesOrderItems += itemsData.length;
    totalSalesPayments += paymentsData.length;

    if (status === SalesOrderStatus.COMPLETED) {
      stockMovementRows.push({
        type: StockMovementType.SALE,
        quantity: itemsData[0].quantity,
        note: `Sale ${orderNumber}`,
        productId: itemsData[0].productId,
        branchId: branch.id,
        salesOrderId: createdOrder.id,
        userId: actor.id,
        createdAt,
      });
      if (i % 3 === 0) {
        pointRows.push({
          customerId: customer.id,
          salesOrderId: createdOrder.id,
          type: PointEntryType.EARN,
          points: Math.max(1, Math.floor(totalAmount)),
          note: `Loyalty earned from ${orderNumber}`,
          createdAt,
        });
      }
    } else if (status === SalesOrderStatus.REFUNDED) {
      stockMovementRows.push({
        type: StockMovementType.RETURN,
        quantity: itemsData[0].quantity,
        note: `Refund return ${orderNumber}`,
        productId: itemsData[0].productId,
        branchId: branch.id,
        salesOrderId: createdOrder.id,
        userId: manager.id,
        createdAt,
      });
    }

    if (i % 2 === 0) {
      activityRows.push({
        action:
          status === SalesOrderStatus.COMPLETED
            ? ActivityAction.SALE_COMPLETED
            : status === SalesOrderStatus.REFUNDED
              ? ActivityAction.REFUND_ISSUED
              : status === SalesOrderStatus.CANCELLED
                ? ActivityAction.SALE_CANCELLED
                : ActivityAction.SALE_CREATED,
        subjectId: createdOrder.id,
        subjectLabel: orderNumber,
        actorId: actor.id,
        actorName: actor.name ?? actor.email,
        storeId: store.id,
        branchId: branch.id,
        amount: totalAmount,
        createdAt,
      });
    }
  }

  // Extra IN / ADJUSTMENT stock movements to cover full year replenishment
  for (let m = 0; m < 60; m += 1) {
    const prod = primaryProducts[m % primaryProducts.length];
    const branch = primaryBranches[m % primaryBranches.length];
    const actor = primaryActors[m % primaryActors.length];
    const isAdjust = m % 4 === 0;
    stockMovementRows.push({
      type: isAdjust ? StockMovementType.ADJUSTMENT : StockMovementType.IN,
      quantity: intBetween(10, 40),
      note: isAdjust
        ? `Periodic cycle-count adjustment #${m + 1}`
        : `Scheduled warehouse replenishment #${m + 1}`,
      productId: prod.id,
      branchId: branch.id,
      userId: actor.id,
      createdAt: dateIn2026(m / 60),
    });
  }

  await prisma.stockMovement.createMany({ data: stockMovementRows });
  await prisma.customerPointEntry.createMany({ data: pointRows });

  // 8. Purchase Orders (40 across 2026)
  for (let p = 0; p < 40; p += 1) {
    const supplier = primarySuppliers[p % primarySuppliers.length];
    const branch = primaryBranches[p % primaryBranches.length];
    const prodA = primaryProducts[(p * 2) % primaryProducts.length];
    const prodB = primaryProducts[(p * 2 + 5) % primaryProducts.length];
    const createdAt = dateIn2026(p / 40);
    const status =
      p % 8 === 7
        ? PurchaseOrderStatus.CANCELLED
        : p % 5 === 4
          ? PurchaseOrderStatus.ORDERED
          : p % 4 === 3
            ? PurchaseOrderStatus.PARTIALLY_RECEIVED
            : PurchaseOrderStatus.RECEIVED;
    const qtyA = intBetween(15, 50);
    const qtyB = intBetween(10, 35);
    const recA =
      status === PurchaseOrderStatus.RECEIVED
        ? qtyA
        : status === PurchaseOrderStatus.PARTIALLY_RECEIVED
          ? Math.floor(qtyA / 2)
          : 0;
    const recB =
      status === PurchaseOrderStatus.RECEIVED
        ? qtyB
        : status === PurchaseOrderStatus.PARTIALLY_RECEIVED
          ? Math.floor(qtyB / 2)
          : 0;

    const po = await prisma.purchaseOrder.create({
      data: {
        orderNumber: `PO-2026-${String(p + 1).padStart(4, '0')}`,
        status,
        branchId: branch.id,
        supplierId: supplier.id,
        orderedById: p % 2 === 0 ? owner.id : manager.id,
        cancelledById:
          status === PurchaseOrderStatus.CANCELLED ? owner.id : null,
        cancelReason:
          status === PurchaseOrderStatus.CANCELLED
            ? 'Supplier out of stock'
            : null,
        cancelledAt:
          status === PurchaseOrderStatus.CANCELLED ? createdAt : null,
        createdAt,
        updatedAt: createdAt,
        items: {
          create: [
            {
              productId: prodA.id,
              quantity: qtyA,
              receivedQuantity: recA,
              unitCost: Number(prodA.cost),
            },
            {
              productId: prodB.id,
              quantity: qtyB,
              receivedQuantity: recB,
              unitCost: Number(prodB.cost),
            },
          ],
        },
      },
    });

    if (p % 4 === 0) {
      activityRows.push({
        action: ActivityAction.PURCHASE_ORDERED,
        subjectId: po.id,
        subjectLabel: po.orderNumber,
        actorId: manager.id,
        actorName: manager.name ?? manager.email,
        storeId: storePrimary.id,
        branchId: branch.id,
        createdAt,
      });
    }
  }

  // 9. Stock Transfers (24) & Stock Counts (12)
  for (let t = 0; t < 24; t += 1) {
    const src = primaryBranches[t % primaryBranches.length];
    const dst = primaryBranches[(t + 1) % primaryBranches.length];
    const prod = primaryProducts[(t * 3) % primaryProducts.length];
    const createdAt = dateIn2026(t / 24);
    const status =
      t % 6 === 5
        ? StockTransferStatus.REQUESTED
        : t % 6 === 4
          ? StockTransferStatus.APPROVED
          : t % 6 === 3
            ? StockTransferStatus.CANCELLED
            : StockTransferStatus.RECEIVED;

    await prisma.stockTransfer.create({
      data: {
        status,
        sourceBranchId: src.id,
        destinationBranchId: dst.id,
        requestedById: staff.id,
        approvedById:
          status === StockTransferStatus.APPROVED ||
          status === StockTransferStatus.RECEIVED
            ? manager.id
            : null,
        receivedById:
          status === StockTransferStatus.RECEIVED ? cashierA.id : null,
        cancelledById:
          status === StockTransferStatus.CANCELLED ? owner.id : null,
        createdAt,
        approvedAt:
          status === StockTransferStatus.APPROVED ||
          status === StockTransferStatus.RECEIVED
            ? createdAt
            : null,
        receivedAt: status === StockTransferStatus.RECEIVED ? createdAt : null,
        cancelledAt:
          status === StockTransferStatus.CANCELLED ? createdAt : null,
        items: {
          create: [{ productId: prod.id, quantity: intBetween(4, 15) }],
        },
      },
    });
  }

  for (let c = 0; c < 12; c += 1) {
    const branch = primaryBranches[c % primaryBranches.length];
    const prod = primaryProducts[(c * 2) % primaryProducts.length];
    const createdAt = dateIn2026(c / 12);
    const status =
      c === 11
        ? StockCountStatus.PENDING_REVIEW
        : c === 10
          ? StockCountStatus.COUNTING
          : StockCountStatus.RECONCILED;

    await prisma.stockCount.create({
      data: {
        branchId: branch.id,
        status,
        openedById: staff.id,
        submittedById:
          status !== StockCountStatus.COUNTING ? staff.id : null,
        reviewedById:
          status === StockCountStatus.RECONCILED ? manager.id : null,
        reviewReason:
          status === StockCountStatus.RECONCILED
            ? 'Monthly audit verified'
            : null,
        createdAt,
        submittedAt: status !== StockCountStatus.COUNTING ? createdAt : null,
        reviewedAt: status === StockCountStatus.RECONCILED ? createdAt : null,
        items: {
          create: [
            {
              productId: prod.id,
              expected: 30,
              movementCount: 2,
              counted: status === StockCountStatus.COUNTING ? null : 29,
            },
          ],
        },
      },
    });
  }

  // 10. Cash Shifts (48 across 2026, including 1 open shift today) + Movements
  let totalShiftMovements = 0;
  for (let s = 0; s < 48; s += 1) {
    const branch = allBranches[s % allBranches.length];
    const actor = branch.id === ari.id ? managerB : primaryActors[s % primaryActors.length];
    const isOpen = s === 47;
    const openedAt = isOpen
      ? new Date(YEAR_END_MS - 3 * 3_600_000)
      : dateIn2026(s / 48, 1);
    const closedAt = isOpen ? null : new Date(openedAt.getTime() + 8 * 3_600_000);
    const openingFloat = 200;
    const expectedCash = roundMoney(openingFloat + intBetween(80, 420));
    const variance = s % 7 === 0 ? -5.5 : s % 11 === 0 ? 3.25 : 0;
    const countedCash = roundMoney(expectedCash + variance);

    const movements = [
      {
        type: CashShiftMovementType.SAFE_DROP,
        amount: 100,
        reason: 'Mid-shift safe drop',
        userId: actor.id,
        createdAt: new Date(openedAt.getTime() + 4 * 3_600_000),
      },
      ...(s % 3 === 0
        ? [
            {
              type:
                s % 2 === 0
                  ? CashShiftMovementType.CASH_IN
                  : CashShiftMovementType.CASH_OUT,
              amount: 25,
              reason: s % 2 === 0 ? 'Change drawer refill' : 'Petty cash supplies',
              userId: actor.id,
              createdAt: new Date(openedAt.getTime() + 2 * 3_600_000),
            },
          ]
        : []),
    ];

    await prisma.cashShift.create({
      data: {
        branchId: branch.id,
        status: isOpen ? CashShiftStatus.OPEN : CashShiftStatus.CLOSED,
        openingFloat,
        expectedCash: isOpen ? null : expectedCash,
        countedCash: isOpen ? null : countedCash,
        variance: isOpen ? null : variance,
        note: isOpen
          ? 'Active shift in progress'
          : `Closed shift #${s + 1} (${branch.code})`,
        openedById: actor.id,
        closedById: isOpen ? null : actor.id,
        openedAt,
        closedAt,
        movements: { create: movements },
      },
    });
    totalShiftMovements += movements.length;
  }

  // 11. Operating Expenses (96 across all 12 months of 2026)
  const expenseCategories: ExpenseCategory[] = [
    ExpenseCategory.RENT,
    ExpenseCategory.UTILITIES,
    ExpenseCategory.PAYROLL,
    ExpenseCategory.SUPPLIES,
    ExpenseCategory.MARKETING,
    ExpenseCategory.OTHER,
  ];
  const expenseRows = Array.from({ length: 96 }, (_, e) => {
    const isExpress = e >= 84;
    const branch = isExpress ? ari : primaryBranches[e % primaryBranches.length];
    const cat = expenseCategories[e % expenseCategories.length];
    const baseAmt =
      cat === ExpenseCategory.RENT
        ? 1150
        : cat === ExpenseCategory.PAYROLL
          ? 850
          : cat === ExpenseCategory.UTILITIES
            ? 195
            : cat === ExpenseCategory.MARKETING
              ? 320
              : 120;
    const amount = roundMoney(baseAmt * (0.85 + rng() * 0.35));
    const incurredAt = dateIn2026(e / 96);
    return {
      storeId: isExpress ? storeSecondary.id : storePrimary.id,
      branchId: branch.id,
      category: cat,
      amount,
      description: `${cat} — ${branch.name} (${incurredAt.toISOString().slice(0, 7)})`,
      incurredAt,
      recordedById: e % 2 === 0 ? owner.id : manager.id,
      createdAt: incurredAt,
    };
  });
  await prisma.expense.createMany({ data: expenseRows });

  // 12. Gift Cards (24) & Transactions (36)
  let totalGiftCardTx = 0;
  for (let g = 0; g < 24; g += 1) {
    const initial = [25, 50, 100, 150][g % 4];
    const redeemed = g % 2 === 0 ? Math.min(initial, 20) : 0;
    const createdAt = dateIn2026(g / 24);
    const txRows = [
      {
        type: GiftCardTransactionType.ISSUE,
        amount: initial,
        note: 'Initial gift card issuance',
        createdAt,
      },
      ...(redeemed > 0
        ? [
            {
              type: GiftCardTransactionType.REDEEM,
              amount: redeemed,
              note: 'POS checkout redemption',
              createdAt: new Date(
                Math.min(createdAt.getTime() + 86_400_000 * 5, YEAR_END_MS),
              ),
            },
          ]
        : []),
    ];

    await prisma.giftCard.create({
      data: {
        storeId: storePrimary.id,
        code: `SP-GC-${String(202601 + g)}`,
        initialBalance: initial,
        balance: initial - redeemed,
        isActive: g < 22,
        expiresAt: new Date(Date.UTC(2027, 11, 31)),
        customerId: primaryCustomers[g % primaryCustomers.length].id,
        createdAt,
        transactions: { create: txRows },
      },
    });
    totalGiftCardTx += txRows.length;
  }

  // 13. Promo Codes, FX Rates, Webhooks, Activity Events
  await prisma.promoCode.createMany({
    data: [
      { storeId: storePrimary.id, code: 'WELCOME10', description: '10% off orders >= $20', type: PromoDiscountType.PERCENTAGE, value: 10, minOrderAmount: 20, maxUses: 500, usedCount: 42, isActive: true },
      { storeId: storePrimary.id, code: 'SAVE5', description: '$5 off orders >= $30', type: PromoDiscountType.FIXED, value: 5, minOrderAmount: 30, maxUses: 300, usedCount: 28, isActive: true },
      { storeId: storePrimary.id, code: 'SUMMER15', description: '15% seasonal promo', type: PromoDiscountType.PERCENTAGE, value: 15, minOrderAmount: 45, maxUses: 200, usedCount: 64, isActive: true },
      { storeId: storePrimary.id, code: 'VIP20', description: '20% VIP loyalty promo', type: PromoDiscountType.PERCENTAGE, value: 20, minOrderAmount: 80, maxUses: 100, usedCount: 19, isActive: true },
      { storeId: storeSecondary.id, code: 'EXPRESS50', description: '50 THB off Express orders', type: PromoDiscountType.FIXED, value: 50, minOrderAmount: 250, maxUses: 400, usedCount: 33, isActive: true },
    ],
  });

  await prisma.currencyRate.createMany({
    data: [
      { baseCurrency: 'USD', quoteCurrency: 'THB', rate: 34.5 },
      { baseCurrency: 'THB', quoteCurrency: 'USD', rate: 0.028986 },
      { baseCurrency: 'USD', quoteCurrency: 'EUR', rate: 0.92 },
      { baseCurrency: 'EUR', quoteCurrency: 'USD', rate: 1.086957 },
      { baseCurrency: 'USD', quoteCurrency: 'JPY', rate: 152.4 },
      { baseCurrency: 'JPY', quoteCurrency: 'USD', rate: 0.006562 },
    ],
  });

  await prisma.webhookEndpoint.createMany({
    data: [
      {
        storeId: storePrimary.id,
        url: 'https://hooks.storepilot.example/ops-events',
        secret: 'whsec_demo_primary_2026',
        events: ['SALE_COMPLETED', 'LOW_STOCK', 'CASH_SHIFT_CLOSED'],
        isActive: true,
      },
      {
        storeId: storePrimary.id,
        url: 'https://hooks.storepilot.example/daily-digest',
        secret: 'whsec_demo_digest_2026',
        events: ['DAILY_DIGEST'],
        isActive: true,
      },
    ],
  });

  await prisma.activityEvent.createMany({ data: activityRows });

  // 14. Daily Business Statistics for ALL of 2026 (2026-01-01 to 2026-12-16 = 350 days)
  const statRows: Array<{
    date: Date;
    revenue: number;
    orderCount: number;
    unitsSold: number;
    productBuyCount: number;
    productReturnCount: number;
    customerCount: number;
  }> = [];

  const statCursor = new Date(Date.UTC(2026, 0, 1));
  const statEnd = new Date(Date.UTC(2026, 11, 16));
  while (statCursor <= statEnd) {
    const dayIndex = Math.floor(
      (statCursor.getTime() - Date.UTC(2026, 0, 1)) / 86_400_000,
    );
    const month = statCursor.getUTCMonth();
    const dow = statCursor.getUTCDay();
    const dom = statCursor.getUTCDate();
    const seasonal = 1 + Math.sin((month / 12) * Math.PI * 2) * 0.28;
    const weekend = dow === 0 || dow === 6 ? 1.42 : 0.94;
    const payday = dom >= 25 || dom <= 3 ? 1.24 : 1;
    const wave = 1 + Math.sin(dayIndex / 6) * 0.18 + Math.cos(dayIndex / 19) * 0.12;
    const orderCount = Math.max(
      10,
      Math.round((22 + month * 2.1 + (dayIndex % 13)) * seasonal * weekend * payday),
    );
    const unitsSold = Math.round(orderCount * (1.8 + (dayIndex % 6) * 0.28));
    const revenue = roundMoney(unitsSold * (5.2 + month * 0.18) * wave);

    statRows.push({
      date: new Date(statCursor),
      revenue,
      orderCount,
      unitsSold,
      productBuyCount: Math.round(unitsSold * 0.64),
      productReturnCount: Math.max(0, Math.round(orderCount * 0.035)),
      customerCount: Math.round(12 + orderCount * 0.45 + (dayIndex % 5)),
    });
    statCursor.setUTCDate(statCursor.getUTCDate() + 1);
  }

  await prisma.businessStatistic.createMany({
    data: statRows.map((day) => ({ ...day, storeId: storePrimary.id })),
  });

  const counts = {
    stores: 2,
    branches: allBranches.length,
    users: 6,
    suppliers: suppliers.length,
    categories: categories.length + 1,
    products: primaryProducts.length + expressProducts.length,
    inventoryStock: inventoryRows.length,
    reorderRules: reorderRules.length,
    customers: customers.length,
    customerSegments: 4,
    salesOrders: 220,
    salesOrderItems: totalSalesOrderItems,
    salesOrderPayments: totalSalesPayments,
    stockMovements: stockMovementRows.length,
    customerPointEntries: pointRows.length,
    purchaseOrders: 40,
    stockTransfers: 24,
    stockCounts: 12,
    cashShifts: 48,
    cashShiftMovements: totalShiftMovements,
    expenses: expenseRows.length,
    giftCards: 24,
    giftCardTransactions: totalGiftCardTx,
    promoCodes: 5,
    currencyRates: 6,
    webhooks: 2,
    activityEvents: activityRows.length,
    businessStatistics2026: statRows.length,
  };

  const grandTotal = Object.values(counts).reduce((sum, n) => sum + n, 0);
  console.log('\nBig-data 2026 seed complete! Record summary:');
  console.table(counts);
  console.log(`GRAND TOTAL RECORDS INSERTED: ${grandTotal}`);
  console.log('Demo logins (password: password123): owner@storepilot.local | manager@storepilot.local | staff@storepilot.local');
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

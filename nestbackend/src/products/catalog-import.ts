import { BadRequestException } from '@nestjs/common';
import type {
  InventoryDomainService,
  TransactionClient,
} from '../inventory/inventory-domain.service';
import type { PrismaService } from '../prisma/prisma.service';
import type {
  ImportProductsDto,
  ImportProductRowDto,
} from './dto/import-products.dto';

export function normalizeRows(rows: ImportProductRowDto[]) {
  return rows.map((row) => ({
    ...row,
    sku: row.sku.trim(),
    name: row.name.trim(),
    categoryName: row.categoryName?.trim() || undefined,
    barcode: row.barcode?.trim() || undefined,
  }));
}

export async function catalogErrors(db: PrismaService, dto: ImportProductsDto) {
  const needsOpeningStock = dto.rows.some((r) => (r.openingStock ?? 0) > 0);

  if (needsOpeningStock && !dto.branchId) {
    throw new BadRequestException(
      'Choose a branch when importing opening stock quantities',
    );
  }

  if (dto.branchId) {
    const branch = await db.branch.findFirst({
      where: { id: dto.branchId, storeId: dto.storeId, archivedAt: null },
      select: { id: true },
    });
    if (!branch) {
      throw new BadRequestException(
        'Choose an active branch from the selected store',
      );
    }
  }
  const barcodes = dto.rows.flatMap((row) =>
    row.barcode ? [row.barcode] : [],
  );
  const existing = await db.product.findMany({
    where: {
      storeId: dto.storeId,
      OR: [
        { sku: { in: dto.rows.map((row) => row.sku), mode: 'insensitive' } },
        ...(barcodes.length ? [{ barcode: { in: barcodes } }] : []),
      ],
    },
    select: { sku: true, barcode: true },
  });
  const skus = new Set(existing.map((item) => item.sku.toLowerCase()));
  const codes = new Set(existing.map((item) => item.barcode).filter(Boolean));
  const seenSkus = new Set<string>();
  const seenCodes = new Set<string>();
  const errors: Array<{ row: number; sku: string; message: string }> = [];
  dto.rows.forEach(({ sku, barcode }, index) => {
    const key = sku.toLowerCase();
    const issues: string[] = [];
    if (seenSkus.has(key)) issues.push('Duplicate SKU inside import file');
    if (skus.has(key)) issues.push('SKU already exists in this store');
    if (barcode && seenCodes.has(barcode))
      issues.push('Duplicate barcode inside import file');
    if (barcode && codes.has(barcode))
      issues.push('Barcode already exists in this store');
    if (issues.length)
      errors.push({ row: index + 1, sku, message: issues.join(', ') });
    seenSkus.add(key);
    if (barcode) seenCodes.add(barcode);
  });
  return errors;
}

async function resolveCategories(
  tx: TransactionClient,
  dto: ImportProductsDto,
) {
  const categoryNames = [
    ...new Set(
      dto.rows
        .map((r) => r.categoryName?.trim())
        .filter((name): name is string => Boolean(name)),
    ),
  ];
  const existingCats = categoryNames.length
    ? await tx.category.findMany({
        where: { storeId: dto.storeId, name: { in: categoryNames } },
        select: { id: true, name: true },
      })
    : [];
  const catByName = new Map(existingCats.map((c) => [c.name, c.id]));
  for (const name of categoryNames) {
    if (!catByName.has(name)) {
      const created = await tx.category.create({
        data: { storeId: dto.storeId, name },
        select: { id: true, name: true },
      });
      catByName.set(created.name, created.id);
    }
  }
  return catByName;
}

export async function insertCatalog(
  tx: TransactionClient,
  dto: ImportProductsDto,
  actorId: string,
  inventory?: InventoryDomainService,
) {
  const catByName = await resolveCategories(tx, dto);
  let count = 0;
  for (const row of dto.rows) {
    const product = await tx.product.create({
      data: {
        storeId: dto.storeId,
        sku: row.sku,
        barcode: row.barcode,
        name: row.name,
        price: row.price,
        cost: row.cost ?? 0,
        description: row.description,
        categoryId: row.categoryName
          ? catByName.get(row.categoryName)
          : undefined,
      },
      select: { id: true },
    });
    if (dto.branchId && (row.openingStock ?? 0) > 0 && inventory) {
      await inventory.createBalance(
        tx,
        {
          branchId: dto.branchId,
          productId: product.id,
          quantity: row.openingStock!,
        },
        actorId,
      );
    }
    count++;
  }
  return count;
}

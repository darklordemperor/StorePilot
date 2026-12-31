import {
  resolveCursorOption,
  resolvePaginationSkip,
} from '../common/dto/pagination-query.dto';
import type { Prisma } from '../generated/prisma/client';
import type { ProductsQueryDto } from './dto/products-query.dto';

const DEFAULT_CATALOG_LIMIT = 50;

export function productListQuery(query: ProductsQueryDto) {
  const search = query.search?.trim();
  const contains = { contains: search, mode: 'insensitive' as const };
  const limit = query.limit ?? DEFAULT_CATALOG_LIMIT;
  const cursor = resolveCursorOption(query);
  return {
    where: {
      storeId: query.storeId,
      categoryId: query.categoryId,
      archivedAt:
        query.view && (query.view === 'archived' ? { not: null } : null),
      isBundle: query.usableAs ? false : undefined,
      parentProductId: query.usableAs === 'parent' ? null : undefined,
      OR: search
        ? [
            { name: contains },
            { sku: contains },
            { barcode: contains },
            { description: contains },
            { category: { name: contains } },
          ]
        : undefined,
    },
    take: limit,
    skip: resolvePaginationSkip({ ...query, limit }),
    ...(cursor ? { cursor } : {}),
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    include: {
      store: { select: { id: true, name: true, code: true } },
      category: { select: { id: true, name: true } },
    },
  } satisfies Prisma.ProductFindManyArgs;
}

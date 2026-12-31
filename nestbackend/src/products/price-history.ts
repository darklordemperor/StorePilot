import { NotFoundException } from '@nestjs/common';
import type { CurrentUser } from '../auth/current-user.decorator';
import { PUBLIC_USER_SELECT } from '../common/constants/prisma-selects';
import { assertStoreAccess } from '../common/tenant-scope';
import { PrismaService } from '../prisma/prisma.service';

export async function priceHistory(
  db: PrismaService,
  id: string,
  user?: CurrentUser,
) {
  if (user && 'findUnique' in db.product) {
    const product = await db.product.findUnique({
      where: { id },
      select: { storeId: true },
    });
    if (!product) {
      throw new NotFoundException('Product not found');
    }
    assertStoreAccess(user, product.storeId);
  }
  return db.productPriceHistory.findMany({
    where: { productId: id },
    orderBy: { createdAt: 'desc' },
    take: 30,
    include: { actor: { select: PUBLIC_USER_SELECT } },
  });
}

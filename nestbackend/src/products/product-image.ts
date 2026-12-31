import { NotFoundException } from '@nestjs/common';
import type { CurrentUser } from '../auth/current-user.decorator';
import {
  deleteReplacedImage,
  saveImageReference,
} from '../common/image-upload.util';
import { assertStoreAccess } from '../common/tenant-scope';
import { PrismaService } from '../prisma/prisma.service';

export async function uploadImage(
  db: PrismaService,
  id: string,
  dataUrl: string,
  user?: CurrentUser,
) {
  const existing = await db.product.findUnique({
    where: { id },
    select: { storeId: true, imageUrl: true },
  });
  if (!existing) {
    throw new NotFoundException('Product not found');
  }
  if (user) assertStoreAccess(user, existing.storeId);
  const updated = await saveImageReference(
    {
      id,
      dataUrl,
      subdir: 'products',
      publicPrefix: '/api/products/images',
      label: 'Product image',
    },
    (storedUrl) =>
      db.product.update({
        where: { id, archivedAt: null },
        data: { imageUrl: storedUrl },
      }),
    (imageUrl) => db.product.count({ where: { imageUrl } }),
  );
  await deleteReplacedImage({
    id,
    previousUrl: existing.imageUrl,
    currentUrl: updated.imageUrl,
    subdir: 'products',
    publicPrefix: '/api/products/images',
    countUses: (imageUrl) => db.product.count({ where: { imageUrl } }),
  });
  return updated;
}

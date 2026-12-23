import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client';
import { rebuildStatistics } from './statistics/rebuild-statistics';

/** Shows how the overview's daily totals differ from the orders. `--apply` corrects them. */
async function main() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error('DATABASE_URL is required');
  const apply = process.argv.includes('--apply');
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString }),
  });
  try {
    const changes = await rebuildStatistics(prisma, { apply });
    console.table(
      changes.map(({ storeId, store, ...change }) => ({
        store: store ?? storeId ?? '(all stores, older totals)',
        ...change,
      })),
    );
    console.log(
      apply
        ? 'The daily totals now match the orders.'
        : 'Nothing was changed. Days without orders, such as demo data, would be removed. Run again with --apply to save.',
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});

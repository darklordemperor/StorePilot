import { Decimal } from '@prisma/client/runtime/client';
import type { Reader, Window } from './forecast-data';

interface MarginRow {
  productId: string | null;
  sku: string | null;
  categoryId: string | null;
  category: string | null;
  net: string;
  cost: string;
  missing: boolean;
  expenses: string;
}

class Margin {
  net = new Decimal(0);
  cost = new Decimal(0);
  allocated = new Decimal(0);
  missing = false;
  add(row: MarginRow, share: Decimal) {
    this.net = this.net.add(row.net);
    this.cost = this.cost.add(row.cost);
    this.missing ||= row.missing;
    this.allocated = this.allocated.add(share);
  }
  totals() {
    return {
      net: this.net.toFixed(2),
      cogs: this.missing ? null : this.cost.toFixed(2),
      expenses: this.allocated.toFixed(2),
      profit: this.missing
        ? null
        : this.net.sub(this.cost).sub(this.allocated).toFixed(2),
      missingCost: this.missing,
    };
  }
}

// Rounded cumulative differences conserve the branch expense down to its last cent.
export function margins(rows: MarginRow[], skip: number, limit: number) {
  const expenses = new Decimal(rows[0]?.expenses ?? 0);
  const total = rows.reduce((acc, r) => acc.add(r.net), new Decimal(0));
  const branch = new Margin();
  const categories = new Map<
    string | null,
    { name: string | null; margin: Margin }
  >();
  const products: Array<{
    productId: string | null;
    sku: string | null;
    net: string;
    cogs: string | null;
    expenses: string;
    profit: string | null;
    missingCost: boolean;
  }> = [];
  let index = 0;
  for (const row of rows) {
    if (!row.productId && new Decimal(row.net).isZero()) continue;
    const cumulative = total.gt(0)
      ? branch.net.add(row.net).mul(expenses).div(total).toDecimalPlaces(2)
      : new Decimal(0);
    const share = cumulative.sub(branch.allocated);
    branch.add(row, share);
    const category = categories.get(row.categoryId) ?? {
      name: row.category,
      margin: new Margin(),
    };
    category.margin.add(row, share);
    categories.set(row.categoryId, category);
    if (index < skip + limit && index >= skip) {
      const item = new Margin();
      item.add(row, share);
      products.push({
        productId: row.productId,
        sku: row.sku,
        ...item.totals(),
      });
    }
    index++;
  }
  const unallocated = expenses.sub(branch.allocated);
  branch.allocated = expenses;
  return {
    branch: branch.totals(),
    unallocated: unallocated.toFixed(2),
    products,
    categories: [...categories]
      .slice(skip, skip + limit)
      .map(([id, c]) => ({ id, name: c.name, ...c.margin.totals() })),
    hasNext: rows.length > skip + limit,
  };
}

export async function profitability(
  db: Reader,
  storeId: string,
  branchId: string,
  w: Window,
  skip: number,
  limit: number,
) {
  const rows = await db.$queryRaw<MarginRow[]>`
 WITH lines AS (
 SELECT o.id AS sale,i.id AS line,p.id AS "productId",p.sku,c.id AS "categoryId",c.name AS category,
  round((o."totalAmount"-o."refundedAmount")*(1-o."taxAmount"/NULLIF(o."totalAmount",0)),2) AS sale_net,
  (i.quantity-i."refundedQuantity")*i."unitCost" AS cost,
  (i.id IS NULL OR (i.quantity>i."refundedQuantity" AND i."unitCost"<=0)) AS missing,
  greatest(i.quantity-i."refundedQuantity",0)*i."unitPrice" AS weight
 FROM "SalesOrder" o
 LEFT JOIN "SalesOrderItem" i ON i."salesOrderId"=o.id
 LEFT JOIN "Product" p ON p.id=i."productId" AND p."storeId"=o."storeId"
 LEFT JOIN "Category" c ON c.id=p."categoryId" AND c."storeId"=o."storeId"
 WHERE o."storeId"=${storeId} AND o."branchId"=${branchId} AND o.status='COMPLETED'
 AND o."completedAt">=${w.from} AND o."completedAt"<${w.end}
 ), shares AS (
 SELECT *,coalesce(sale_net,0)*coalesce(weight/nullif(sum(weight) over(partition by sale),0),
  1::numeric/count(*) over(partition by sale)) AS amount FROM lines
 ), running AS (
 SELECT *,sum(amount) over(partition by sale order by line) AS cumulative FROM shares
 ), by_product AS (
 SELECT "productId",sku,"categoryId",category,
 sum(round(cumulative,2)-round(cumulative-amount,2)) AS net,sum(cost) AS cost,bool_or(missing) AS missing
 FROM running GROUP BY 1,2,3,4
 ), spending AS (
 SELECT coalesce(sum(amount),0)::text AS expenses FROM "Expense"
 WHERE "storeId"=${storeId} AND "branchId"=${branchId}
 AND "incurredAt">=${w.from} AND "incurredAt"<${w.end}
 )
 SELECT "productId",sku,"categoryId",category,coalesce(net,0)::text AS net,
 coalesce(cost,0)::text AS cost,coalesce(missing,false) AS missing,expenses
 FROM spending LEFT JOIN by_product ON true ORDER BY sku,"productId"`;
  return margins(rows, skip, limit);
}

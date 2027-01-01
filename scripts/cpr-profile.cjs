// Loaded only by the disposable benchmark. Children are subtracted from parent timings.
module.exports = function instrument(load, getSample) {
  const probes = [
    ["sales-orders/create-sale", "findSubmittedSale"],
    ["sales-orders/create-sale", "insertSale"],
    ["sales-orders/sale-pricing", "priceSale"],
    ["sales-orders/sale-pricing", "salePayments"],
    ["sales-orders/sale-stock", "expandBundleStockItems"],
    ["sales-orders/sale-fulfillment", "completeSale", "SaleFulfillment"],
    [
      "inventory/inventory-domain.service",
      "deductStockBatch",
      "InventoryDomainService",
    ],
    ["statistics/statistics.service", "syncMetrics", "StatisticsService"],
    ["activity/record-activity", "recordSaleActivity"],
  ];
  for (const [file, key, type] of probes) {
    const source = load("./dist/src/" + file + ".js");
    const target = type ? source[type].prototype : source;
    const original = target[key];
    target[key] = async function (...args) {
      const row = getSample();
      const start = performance.now();
      try {
        return await original.apply(this, args);
      } finally {
        if (row)
          row.phases[key] = (row.phases[key] ?? 0) + performance.now() - start;
      }
    };
  }
  return (row) => {
    const p = row.phases;
    for (const [, key] of probes)
      if (!Number.isFinite(p[key])) throw Error("Missing probe " + key);
    if (!p.orderInsertSql) throw Error("No order persistence observed");
    p.insertOther =
      p.insertSale - p.priceSale - p.salePayments - p.orderInsertSql;
    p.fulfillmentOther =
      p.completeSale -
      p.deductStockBatch -
      p.syncMetrics -
      p.expandBundleStockItems;
    p.transactionOther =
      row.tx -
      p.findSubmittedSale -
      p.insertSale -
      p.completeSale -
      p.recordSaleActivity;
    delete p.insertSale;
    delete p.completeSale;
  };
};

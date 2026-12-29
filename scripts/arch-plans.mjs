import assert from 'node:assert/strict';

// Only inside the isolated serial test process. Replay bound SELECTs, never log parameters.
export function capture(Client, path, samples) {
  if (!['statistics/executive-summary', 'crm/report'].includes(path))
    return () => {};
  const original = Client.prototype.query;
  Client.prototype.query = function (...args) {
    const sql = args[0].text ?? args[0];
    const values = args[0].values ?? args[1];
    if (
      typeof sql === 'string' &&
      /^\s*(SELECT|WITH)\b/i.test(sql) &&
      /"SalesOrder(Item|Payment)?"|"SalesRefund"/.test(sql)
    ) {
      const key =
        path === 'crm/report'
          ? 'buyers'
          : sql.includes('WITH grouped AS')
            ? 'summary'
            : sql.match(/FROM (?:"public"\.)?"(\w+)"/i)?.[1];
      if (key && !samples.has(key))
        samples.set(key, { sql, values: Array.isArray(values) ? values : [] });
    }
    return original.apply(this, args);
  };
  return () => {
    Client.prototype.query = original;
  };
}
function nodes(plan) {
  return [
    {
      op: plan['Node Type'],
      table: plan['Relation Name'],
      index: plan['Index Name'],
      rows: plan['Actual Rows'],
      loops: plan['Actual Loops'],
    },
    ...(plan.Plans ?? []).flatMap(nodes),
  ];
}
const median = (a) => a.slice().sort((a, b) => a - b)[Math.floor(a.length / 2)];
export async function explain(pg, samples) {
  assert(
    samples.has('buyers') && samples.size >= 2,
    'Missing SQL captures: ' + [...samples.keys()],
  );
  const result = {};
  await pg.query('BEGIN READ ONLY');
  try {
    for (const [key, { sql, values }] of samples) {
      const times = [];
      for (let i = 0; i < 10; i++) {
        const serialize = +pg.serverVersion >= 170000 ? 'SERIALIZE TEXT,' : '';
        const { rows } = await pg.query(
          'EXPLAIN (ANALYZE,BUFFERS,' + serialize + 'FORMAT JSON) ' + sql,
          values,
        );
        const plan = rows[0]['QUERY PLAN'][0];
        if (i) times.push(plan['Execution Time']);
        if (i === 9)
          result[key] = {
            times,
            median: median(times),
            hits: plan.Plan['Shared Hit Blocks'],
            reads: plan.Plan['Shared Read Blocks'],
            nodes: nodes(plan.Plan),
          };
      }
    }
  } finally {
    await pg.query('ROLLBACK');
  }
  return result;
}
export async function writeCosts(pg, fixture) {
  const bytes = await pg.query(
    'SELECT pg_indexes_size(\'"SalesOrderItem"\')::text AS bytes',
  );
  const {
    rows: [pair],
  } = await pg.query(
    'SELECT id AS sale,(SELECT id FROM "Product" WHERE "storeId"=$1 AND sku=\'SCALECRM\') AS product FROM "SalesOrder" WHERE "storeId"=$1 AND "orderNumber"=\'ScaleCRM-0-0\'',
    [fixture.store],
  );
  const costs = { insert: [], update: [] };
  for (let i = 0; i < 6; i++) {
    await pg.query('BEGIN');
    try {
      for (const [kind, sql, params] of [
        [
          'insert',
          'INSERT INTO "SalesOrderItem"(id,"salesOrderId","productId",quantity,"unitPrice","unitCost","lineTotal") SELECT \'arch01-write-\'||n,$1,$2,1,100,40,100 FROM generate_series(1,500) n',
          [pair.sale, pair.product],
        ],
        [
          'update',
          'UPDATE "SalesOrderItem" SET "refundedQuantity"=1 WHERE "salesOrderId"=$1 AND id LIKE \'arch01-write-%\'',
          [pair.sale],
        ],
      ]) {
        const { rows } = await pg.query(
          'EXPLAIN (ANALYZE,BUFFERS,WAL,FORMAT JSON) ' + sql,
          params,
        );
        const plan = rows[0]['QUERY PLAN'][0];
        assert.equal(plan.Plan.Plans[0]['Actual Rows'], 500);
        if (i)
          costs[kind].push({
            ms: plan['Execution Time'],
            wal: plan.Plan['WAL Bytes'],
          });
      }
    } finally {
      await pg.query('ROLLBACK');
    }
  }
  return { indexBytes: bytes.rows[0].bytes, ...costs };
}

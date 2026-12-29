import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

export const { Client } = createRequire(new URL('../nestbackend/package.json', import.meta.url))('pg');
const sql = readFileSync(new URL('./finance-audit.sql', import.meta.url), 'utf8');

export async function audit(client, { store, branch, limit = '50' }) {
  if (!store?.trim() || (branch !== undefined && !branch.trim()) ||
      !/^\d+$/.test(limit) || Number(limit) < 1 || Number(limit) > 500) {
    throw Error('Invalid scope or limit');
  }
  const { rows: [report] } = await client.query(sql, [store, branch ?? null, Number(limit)]);
  if (!report.branches && (branch || !(await client.query('SELECT 1 FROM "Store" WHERE id=$1',[store])).rowCount)) {
    throw Error('Unknown scope');
  }
  return report;
}

async function main() {
  const field = { type: 'string' };
  const { values } = parseArgs({ options: { store: field, branch: field, limit: field } });
  if (!process.env.DATABASE_URL) throw Error('Missing database');
  const client = new Client({ connectionString: process.env.DATABASE_URL, connectionTimeoutMillis: 5000 });
  try {
    await client.connect();
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout = '60s'");
    const report = await audit(client, values);
    await client.query('COMMIT');
    console.log(JSON.stringify(report));
    if (report.count) process.exitCode = 1;
  } finally {
    await client.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(() => {
    console.error('Audit failed. Check DATABASE_URL, --store, optional --branch and --limit (1-500).');
    process.exitCode = 2;
  });
}

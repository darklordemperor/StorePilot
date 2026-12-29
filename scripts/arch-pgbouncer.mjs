// Two loopback-only endpoints on a fresh Docker network. No project database is used.
import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { Client } from './finance-audit.mjs';

const network = 'arch02-' + randomBytes(6).toString('hex');
const db = network + '-db',
  proxy = network + '-pool',
  database = 'pool_compare_test';
const password = randomBytes(20).toString('hex');
const env = {
  ...process.env,
  POSTGRES_PASSWORD: password,
  DB_PASSWORD: password,
};
const docker = (...args) =>
  execFileSync('docker', args, {
    encoding: 'utf8',
    windowsHide: true,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
const port = (name) => docker('port', name, '5432/tcp').split(':').at(-1);
const url = (name) =>
  'postgresql://postgres:' +
  password +
  '@127.0.0.1:' +
  port(name) +
  '/' +
  database;
async function ready(name) {
  for (let i = 0; i < 45; i++) {
    const c = new Client({
      connectionString: url(name),
      connectionTimeoutMillis: 1000,
    });
    try {
      await c.connect();
      await c.query('SELECT 1');
      return;
    } catch {
      await sleep(500);
    } finally {
      await c.end().catch(() => {});
    }
  }
  throw Error('Not ready: ' + name);
}
function run(name, args) {
  const connectionString = url(name);
  const r = execFileSync(process.execPath, args, {
    windowsHide: true,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    env: {
      ...process.env,
      DATABASE_URL: connectionString,
      STOREPILOT_TEST_DATABASE_URL: connectionString,
    },
  });
  if (args[0] === 'scripts/arch-pool.cjs')
    console.log(
      name === db ? 'direct' : 'transaction',
      r.trim().split('\n').at(-1),
    );
}
const serverArgs = [
  '--network',
  network,
  '-p',
  '127.0.0.1::5432',
  '--memory=400m',
  '--cpus=1',
];
const image =
  'edoburu/pgbouncer@sha256:60da975e9d47dd4785df5f855ee803dd54a185cc9509a6c81497b18756cabc08';
const owned = [];
let stage = 'network';
try {
  docker('network', 'create', network);
  stage = 'PostgreSQL';
  owned.push(
    docker(
      'run',
      '-d',
      '--name',
      db,
      ...serverArgs,
      '-e',
      'POSTGRES_PASSWORD',
      '-e',
      'POSTGRES_DB=' + database,
      'postgres:18-alpine',
    ),
  );
  await ready(db);
  // Transaction pooling cannot depend on per-client startup parameters.
  docker(
    'exec',
    db,
    'psql',
    '-U',
    'postgres',
    '-d',
    database,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    "ALTER ROLE postgres SET timezone='UTC'; ALTER ROLE postgres SET statement_timeout='3s'; ALTER ROLE postgres SET idle_in_transaction_session_timeout='3s';",
  );
  stage = 'direct migration';
  run(db, [
    'node_modules/prisma/build/index.js',
    'migrate',
    'deploy',
    '--config',
    'nestbackend/prisma.config.ts',
  ]);
  stage = 'transaction pool';
  owned.push(
    docker(
      'run',
      '-d',
      '--name',
      proxy,
      ...serverArgs,
      '-e',
      'DB_HOST=' + db,
      '-e',
      'DB_USER=postgres',
      '-e',
      'DB_PASSWORD',
      '-e',
      'DB_NAME=' + database,
      '-e',
      'POOL_MODE=transaction',
      '-e',
      'DEFAULT_POOL_SIZE=4',
      '-e',
      'AUTH_TYPE=scram-sha-256',
      '-e',
      'IGNORE_STARTUP_PARAMETERS=extra_float_digits,options,statement_timeout,idle_in_transaction_session_timeout',
      image,
    ),
  );
  await ready(proxy);
  console.log(docker('exec', proxy, 'pgbouncer', '--version').split('\n')[0]);
  for (const name of [db, proxy]) {
    stage = name === db ? 'direct benchmark' : 'transaction benchmark';
    run(name, ['scripts/arch-pool.cjs']);
  }
} catch (error) {
  console.error(
    stage,
    String(error.stderr ?? error.message)
      .replaceAll(password, '[redacted]')
      .slice(-450),
  );
  process.exitCode = 1;
} finally {
  for (const id of owned.reverse()) docker('rm', '-f', '-v', id);
  docker('network', 'rm', network);
}

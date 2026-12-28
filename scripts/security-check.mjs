import { spawnSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const root = resolve(import.meta.dirname, '..');
const inject = process.argv.includes('--fail-fixture');
const name = 'pilot-security-' + randomUUID();
const postgres =
  'postgres@sha256:8b91ad9fee480dd9c050dd82285299bd6922db2a7cf19afb00fdb936ec561ce5';
const prom =
  'prom/prometheus@sha256:a6f2ddb4d32d78318cb4b13444db5bc15121785be19b74599ae1067a9a20761c';
const sandbox = mkdtempSync(join(tmpdir(), 'pilot-sec-'));
const output = join(root, 'output', 'security');
const secret = () => randomBytes(32).toString('hex');
const env = {
  ...process.env,
  POSTGRES_PASSWORD: secret(),
  JWT_SECRET: secret(),
  JWT_KEYS: '',
  API_ERROR_LOG_FILE: join(sandbox, 'errors.jsonl'),
  NODE_ENV: 'test',
  REDIS_URL: '',
  SMTP_HOST: '',
  OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: '',
  MEDIA_STORAGE_DRIVER: 'local',
  PRODUCT_UPLOAD_DIR: join(sandbox, 'uploads'),
};
const report = { fixture: inject, steps: [], passed: false, cleanup: false };
let created = false;
let phase = 'setup';
function run(bin, args) {
  const res = spawnSync(bin, args, {
    cwd: root,
    env,
    windowsHide: true,
    timeout: 240000,
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  });
  const text = (res.stdout ?? '') + '\n' + (res.stderr ?? '');
  if (res.error || res.status !== 0) {
    // Only report static file names and numeric diagnostics, never tool output.
    for (const match of text.matchAll(
      /^FAIL (?:src|test)\/([a-z0-9./-]+\.ts)\s*$/gm,
    ))
      console.error('SECURITY failed suite', match[1]);
    for (const match of text.matchAll(
      /\b(?:TS\d{4}|P\d{4}|(?:Expected|Received): \d+|\d+ failed)\b/g,
    ))
      console.error(match[0]);
    for (const match of text.matchAll(/\b[\w-]+\.e2e-spec\.ts:\d+:\d+|ECONNRESET/g))
      console.error(match[0]);
    throw Error(phase);
  }
  return text;
}
const docker = (...args) => run('docker', args).trim();
const npm = (...args) =>
  run(process.execPath, [process.env.npm_execpath, ...args]);
function step(label, fn) {
  phase = label;
  const start = Date.now();
  const result = fn();
  const count =
    typeof result === 'string'
      ? /Tests:\s+(\d+) passed, (\d+) total/.exec(result)
      : null;
  if (['unit', 'database'].includes(label) && (!count || count[1] !== count[2]))
    throw Error('Skipped tests');
  report.steps.push({
    label,
    ms: Date.now() - start,
    ...(count ? { tests: Number(count[1]) } : {}),
  });
  console.log('SECURITY pass', label, count?.[1] ?? '');
}
function prepare() {
  docker(
    'run',
    '-d',
    '--name',
    name,
    '--cpus',
    '0.5',
    '--memory',
    '512m',
    '--pids-limit',
    '128',
    '-e',
    'POSTGRES_PASSWORD',
    '-e',
    'POSTGRES_DB=security_test',
    '-p',
    '127.0.0.1::5432',
    postgres,
  );
  created = true;
  const binding = docker('port', name, '5432/tcp');
  if (!/^127\.0\.0\.1:\d+$/.test(binding)) throw Error('Unexpected binding');
  env.DATABASE_URL =
    'postgresql://postgres:' +
    env.POSTGRES_PASSWORD +
    '@' +
    binding +
    '/security_test';
  env.STOREPILOT_TEST_DATABASE_URL = env.DATABASE_URL;
  docker(
    'exec',
    name,
    'sh',
    '-ec',
    'for i in $(seq 1 60); do pg_isready -h 127.0.0.1 -U postgres -d security_test && exit 0; sleep 1; done; exit 1',
  );
}
function rules() {
  docker(
    'run',
    '--rm',
    '--network',
    'none',
    '--cpus',
    '0.5',
    '--memory',
    '384m',
    '--entrypoint',
    '/bin/promtool',
    '-v',
    join(root, 'monitoring', 'prometheus-alerts.yml') +
      ':/etc/prometheus/alerts.yml:ro',
    '-v',
    join(root, 'monitoring', 'prometheus-alerts.test.yml') +
      ':/etc/prometheus/alerts.test.yml:ro',
    prom,
    'test',
    'rules',
    '/etc/prometheus/alerts.test.yml',
  );
}
try {
  step('disposable-postgres', prepare);
  if (inject)
    step('invalid-config-fixture', () =>
      run(process.execPath, [
        '--input-type=module',
        '-e',
        "import {validate} from './scripts/production.mjs';validate({PILOT_API_IMAGE:'invalid'})",
      ]),
    );
  step('configuration', () =>
    run(process.execPath, [
      '--test',
      '--test-concurrency=1',
      'scripts/production.test.mjs',
    ]),
  );
  step('alert-rules', rules);
  step('generate', () => npm('run', 'db:generate'));
  step('migrate', () => npm('run', 'db:deploy'));
  step('unit', () =>
    npm(
      '--workspace',
      'nestbackend',
      'run',
      'test',
      '--',
      '--runInBand',
      'security-boundaries.spec',
      'security-logging.spec',
      'media-security.spec',
      'products.service.spec',
      'auth.service.spec',
      'api-exception.filter.spec',
      'request-logger.middleware.spec',
      'purchase-order.dto.spec',
      'activity.service.spec',
      'user-throttler.guard.spec',
      'store-record.guard.spec',
      'roles.guard.spec',
      'events.controller.spec',
      'api-keys.service.spec',
    ),
  );
  step('database', () =>
    npm(
      '--workspace',
      'nestbackend',
      'run',
      'test:e2e',
      '--',
      '--runInBand',
      'store-isolation.e2e-spec',
      'sign-in.e2e-spec',
      'password-reset.e2e-spec',
    ),
  );
  step('build', () => npm('--workspace', 'nestbackend', 'run', 'build'));
  step('openapi', () => npm('run', 'openapi:check'));
  report.passed = true;
} catch {
  report.failure = phase;
  console.error('SECURITY failed', phase);
  process.exitCode = 1;
} finally {
  try {
    if (created) docker('rm', '-f', '-v', name);
    rmSync(sandbox, { recursive: true, force: true });
    if (docker('ps', '-aq', '--filter', 'name=^/' + name + '$'))
      throw Error('Container remained');
    report.cleanup = true;
  } catch {
    report.passed = false;
    process.exitCode = 1;
  }
  mkdirSync(output, { recursive: true });
  const json = JSON.stringify(report, null, 2) + '\n';
  if (
    [
      env.POSTGRES_PASSWORD,
      env.JWT_SECRET,
      'SECURITY_FIXTURE_PRIVATE_8642',
    ].some((value) => json.includes(value))
  )
    throw Error('Unsafe report');
  writeFileSync(join(output, inject ? 'negative.json' : 'results.json'), json);
  console.log('SECURITY cleanup', report.cleanup);
}

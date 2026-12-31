import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, rmdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const sitePort = Number(process.env.STOREPILOT_BROWSER_PORT ?? 3100);
assert(Number.isInteger(sitePort) && sitePort > 0 && sitePort <= 65535 && sitePort !== 3001, 'Invalid browser test port');
const site = 'http://localhost:' + sitePort;
const api = 'http://localhost:3001/api';
const artifactDirectory = process.env.STOREPILOT_BROWSER_ARTIFACTS;
const password = 'password123';

async function ensurePortAvailable(port) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, () => server.close(resolve));
  });
}

/** Accepts every email and keeps its text. */
async function startMailServer() {
  const emails = [];
  const server = createServer((socket) => {
    let message;
    socket.write('220 ready\r\n');
    socket.on('error', () => undefined);
    socket.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      if (message === undefined) {
        const verb = text.slice(0, 4).toUpperCase();
        if (verb === 'DATA') message = '';
        socket.write({ DATA: '354 go\r\n', QUIT: '221 bye\r\n' }[verb] ?? '250 ok\r\n');
        return;
      }
      message += text;
      if (!message.endsWith('\r\n.\r\n')) return;
      const [headers, body] = message.slice(0, -5).split(/\r\n\r\n(.*)/s);
      emails.push({ headers, text: Buffer.from(body, 'base64').toString('utf8') });
      message = undefined;
      socket.write('250 queued\r\n');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { emails, port: server.address().port, close: () => new Promise((resolve) => server.close(resolve)) };
}

async function startBrowserApp() {
  const database = process.env.STOREPILOT_BROWSER_DATABASE_URL;
  assert(database && new URL(database).pathname.endsWith('_test'), 'Set STOREPILOT_BROWSER_DATABASE_URL to the migrated, seeded disposable test database.');
  await Promise.all([3001, sitePort].map(ensurePortAvailable));
  const root = path.join(import.meta.dirname, '..', '..');
  const backendDirectory = path.join(root, 'nestbackend');
  const frontendDirectory = path.join(root, 'nextjsfrontend');
  const services = [];
  const logDirectory = await mkdtemp(path.join(tmpdir(), 'storepilot-browser-'));
  const errorLog = path.join(logDirectory, 'errors.jsonl');
  const mail = await startMailServer();

  function start(name, args, cwd, overrides = {}) {
    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...process.env, ...overrides },
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const output = [];
    child.stdout.on('data', (chunk) => output.push(chunk.toString()));
    child.stderr.on('data', (chunk) => output.push(chunk.toString()));
    child.on('error', (error) => output.push(error.message));
    services.push({ name, child, output });
  }

  async function stop() {
    await Promise.all(services.map(async ({ child }) => {
      if (child.pid && child.exitCode === null && child.signalCode === null) {
        const exited = once(child, 'exit');
        child.kill();
        // A stuck test server must not consume the remaining CI job timeout.
        const deadline = setTimeout(() => child.kill('SIGKILL'), 10_000);
        try {
          await exited;
        } finally {
          clearTimeout(deadline);
        }
      }
    }));
    await mail.close();
    await rm(errorLog, { force: true });
    await rmdir(logDirectory);
  }

  const next = fileURLToPath(import.meta.resolve('next/dist/bin/next'));
  try {
    start('Nest', ['dist/src/main.js'], backendDirectory, {
      DATABASE_URL: database,
      JWT_SECRET: 'storepilot-local-browser-test',
      FRONTEND_ORIGIN: site,
      PORT: '3001',
      API_ERROR_LOG_FILE: errorLog,
      THROTTLE_DISABLED: 'true',
      SMTP_HOST: '127.0.0.1',
      SMTP_PORT: String(mail.port),
      SMTP_FROM: 'storepilot@example.com',
    });
    start('Next', [next, 'start', '--hostname', 'localhost', '--port', String(sitePort)], frontendDirectory);

    // A busy computer can need most of a minute to load the API.
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline) {
      const ready = await Promise.all([api, `${site}/login`].map((url) =>
        fetch(url, { signal: AbortSignal.timeout(1_000) }).then((response) => response.ok).catch(() => false),
      ));
      if (ready.every(Boolean)) {
        const browser = await chromium.launch({ channel: process.env.STOREPILOT_BROWSER_CHANNEL || undefined });
        return { browser, emails: mail.emails, stop };
      }
      if (services.some(({ child }) => child.exitCode !== null)) break;
      await delay(200);
    }
    throw new Error(services.map(({ name, output }) => `${name}\n${output.join('').split('\n').slice(-12).join('\n')}`).join('\n'));
  } catch (error) {
    await stop();
    throw error;
  }
}

async function call(endpoint, { token, method = 'GET', data } = {}) {
  const response = await fetch(api + endpoint, {
    method,
    headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
    body: data ? JSON.stringify(data) : undefined,
  });
  return { status: response.status, body: await response.json() };
}

async function signIn(page, role, language = 'en') {
  await page.addInitScript((locale) => {
    if (!localStorage.getItem('storepilot.language')) localStorage.setItem('storepilot.language', locale);
  }, language);
  await page.goto(`${site}/login`);
  await page.locator('form input[type=email]').fill(`${role}@storepilot.local`);
  await page.locator('form input[type=password]').fill(password);
  const result = page.waitForResponse((response) => response.url() === `${api}/auth/login` && response.request().method() === 'POST');
  await page.locator('form button').click();
  const response = await result;
  const parent = await response.request().headerValue('traceparent');
  assert.match(parent ?? '', /^00-[a-f0-9]{32}-[a-f0-9]{16}-00$/);
  assert.equal(response.status(), 201);
  const auth = await response.json();
  assert.equal(auth.user.role, role.toUpperCase());
  await page.waitForURL(`${site}/dashboard`);
  await page.getByRole('main').waitFor();
  return auth;
}

async function openDashboardPage(page, route) {
  const nav = page.getByRole('navigation').filter({ has: page.locator('a[href="/dashboard"]') });
  await nav.locator(`a[href="${route}"]`).click();
  await page.waitForURL(site + route);
  await page.getByRole('main').waitFor();
}

async function screenshot(target, name, options = {}) {
  if (!artifactDirectory) return;
  const destination = path.join(artifactDirectory, `${name}.png`);
  await mkdir(path.dirname(destination), { recursive: true });
  await target.screenshot({ ...options, path: destination, animations: 'disabled' });
}

export { site, api, startBrowserApp, signIn, openDashboardPage, call, screenshot };

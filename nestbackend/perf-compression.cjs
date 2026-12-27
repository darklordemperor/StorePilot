// Run after the backend build. Synthetic HTTP fixture, no database or credentials.
const express = require('express');
const {
  responseCompressionMiddleware,
} = require('./dist/src/common/middleware/compression.middleware');
const {
  gzipSync,
  brotliCompressSync,
  gunzipSync,
  brotliDecompressSync,
} = require('node:zlib');
const { monitorEventLoopDelay } = require('node:perf_hooks');
const { execFileSync } = require('node:child_process');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const docker = (...args) =>
  execFileSync('docker', args, { encoding: 'utf8' }).trim();
const body = JSON.stringify(
  Array.from({ length: 1000 }, (_, i) => ({
    sku: 'SKU-' + i,
    name: 'Coffee ' + i,
    price: 25 + i,
    stock: i % 100,
    description: 'Product in a multi-branch catalogue',
  })),
);
function read(port, route, encoding) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    require('node:http')
      .get(
        {
          host: '127.0.0.1',
          port,
          path: '/api/' + route,
          headers: { 'accept-encoding': encoding },
        },
        (r) => {
          const chunks = [];
          r.on('data', (b) => chunks.push(b));
          r.on('end', () =>
            resolve({
              data: Buffer.concat(chunks),
              ms: performance.now() - started,
              encoding: r.headers['content-encoding'] || 'identity',
            }),
          );
          r.on('error', reject);
        },
      )
      .on('error', reject);
  });
}
async function run() {
  const app = express();
  app.get('/api/legacy', (req, res) => {
    const br = req.headers['accept-encoding'] === 'br';
    res
      .type('json')
      .set('Content-Encoding', br ? 'br' : 'gzip')
      .send(br ? brotliCompressSync(body) : gzipSync(body));
  });
  app.use(responseCompressionMiddleware);
  app.get('/api/live', (_, res) => res.type('json').send(body));
  app.get('/api/csv', (_, res) => res.type('text/csv').send(body));
  app.get('/api/encoded', (_, res) =>
    res.type('json').set('Content-Encoding', 'gzip').send(gzipSync(body)),
  );
  app.get('/api/plain', (_, res) =>
    res.type('json').set('Cache-Control', 'no-transform').send(body),
  );
  app.get('/api/events/stream', (_, res) =>
    res.type('text/event-stream').send('data: ' + body + '\n\n'),
  );
  const server = app.listen(0);
  await once(server, 'listening');
  const port = server.address().port;
  const dir = fs.mkdtempSync(
    path.join(require('node:os').tmpdir(), 'sp-proxy-'),
  );
  const conf = path.join(dir, 'default.conf');
  let id;
  try {
    fs.writeFileSync(
      conf,
      fs
        .readFileSync('../nginx/storepilot.conf', 'utf8')
        .replace('backend:3001', 'host.docker.internal:' + port)
        .replace('frontend:3000', 'host.docker.internal:' + port),
    );
    id = docker(
      'run',
      '--rm',
      '-d',
      '-v',
      conf + ':/etc/nginx/conf.d/default.conf:ro',
      '-p',
      '127.0.0.1::80',
      'nginx:alpine',
    );
    const proxy = Number(docker('port', id, '80/tcp').split(':').pop());
    await new Promise((r) => setTimeout(r, 1000));
    for (const target of [port, proxy]) {
      for (const route of [
        'live',
        'csv',
        'encoded',
        'events/stream',
        'plain',
      ]) {
        for (const encoding of ['gzip', 'br', 'identity']) {
          if (route === 'encoded' && encoding !== 'gzip') continue;
          const r = await read(target, route, encoding);
          const expected =
            route === 'events/stream' ? 'data: ' + body + '\n\n' : body;
          const decode = {
            gzip: gunzipSync,
            br: brotliDecompressSync,
            identity: (b) => b,
          }[r.encoding];
          assert.equal(
            decode(r.data).toString() === expected,
            true,
            route + ' ' + encoding,
          );
          if (route === 'events/stream' || route === 'plain')
            assert.equal(r.encoding, 'identity', route);
          else assert.equal(r.encoding, encoding);
        }
      }
      for (const enc of ['gzip', 'br', 'identity']) {
        for (const route of target === proxy || enc === 'identity'
          ? ['live']
          : ['legacy', 'live']) {
          await read(target, route, enc);
          const lag = monitorEventLoopDelay({ resolution: 1 });
          lag.enable();
          const cpu = process.cpuUsage(),
            start = performance.now();
          const results = (
            await Promise.all(
              Array.from({ length: 8 }, async () => {
                const list = [];
                for (let i = 0; i < 10; i++)
                  list.push(await read(target, route, enc));
                return list;
              }),
            )
          )
            .flat()
            .sort((a, b) => a.ms - b.ms);
          const duration = performance.now() - start,
            used = process.cpuUsage(cpu);
          lag.disable();
          console.log(
            target === proxy ? 'proxy' : 'direct',
            route,
            enc,
            JSON.stringify({
              bytes: results[0].data.length,
              p95: results[75].ms,
              lag95: lag.percentile(95) / 1e6,
              rps: 80000 / duration,
              cpuMs: (used.system + used.user) / 1000,
              rss: process.memoryUsage().rss,
            }),
          );
        }
      }
    }
  } finally {
    server.close();
    if (id) docker('stop', '-t', '1', id);
    fs.unlinkSync(conf);
    fs.rmdirSync(dir);
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});

const fs = require("node:fs");
const path = require("node:path");
const { gzipSync } = require("node:zlib");
const root = path.resolve(__dirname, "../nextjsfrontend/.next");
const reports = {};
for (const page of [
  "dashboard",
  "dashboard/products",
  "dashboard/sales-orders",
  "dashboard/branch-performance",
]) {
  require(
    path.join(root, "server/app", page, "page_client-reference-manifest.js"),
  );
  const entries = globalThis.__RSC_MANIFEST["/" + page + "/page"].entryJSFiles;
  const chunks = Object.entries(entries).find(([key]) =>
    key.endsWith("/app/" + page + "/page"),
  )[1];
  const files = [...new Set(chunks)].map((file) =>
    fs.readFileSync(path.join(root, file)),
  );
  reports[page] = {
    chunks: files.length,
    bytes: files.reduce((n, b) => n + b.length, 0),
    gzip: files.reduce((n, b) => n + gzipSync(b).length, 0),
  };
}

if (require.main === module) console.log(reports);
module.exports = reports;

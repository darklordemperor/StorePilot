import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  statfs,
  lstat,
  realpath,
} from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const pair = /^auto-pilot-\d{8}-\d{6}$/;
const files = (id) => [id + ".dump.gpg", id + "-images.tar.gpg"];
async function hash(path) {
  const digest = createHash("sha256");
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest("hex");
}
export async function replicate(source, target, reserve = 1024 ** 3) {
  if ((await realpath(source)) === (await realpath(target)))
    throw Error("Vault must be separate");
  if (
    !Number.isSafeInteger(reserve) ||
    reserve < 0 ||
    (await readFile(join(target, ".storepilot-vault"), "utf8")).trim() !== "v1"
  )
    throw Error("Wrong vault or capacity policy");
  const ids = [
    ...new Set(
      (await readdir(source))
        .filter((n) => n.endsWith(".gpg"))
        .map((n) => n.replace(/(\.dump|-images\.tar)\.gpg$/, ""))
        .filter((n) => pair.test(n)),
    ),
  ].sort();
  if (!ids.length) throw Error("No encrypted pair");
  const done = [];
  for (const id of ids) {
    const paths = files(id);
    const info = await Promise.all(paths.map((n) => lstat(join(source, n))));
    if (info.some((s) => !s.isFile() || !s.size)) throw Error("Invalid pair");
    if (id === ids.at(-1) && Date.now() - info[0].mtimeMs > 26 * 3600000)
      throw Error("Stale snapshot");
    const dest = join(target, id);
    const existing = await lstat(dest).catch((e) => {
      if (e.code !== "ENOENT") throw e;
    });
    if (existing && !existing.isDirectory()) throw Error("Unsafe destination");
    const bytes = info[0].size + info[1].size;
    const { bavail, bsize } = await statfs(target);
    if (bavail * bsize < reserve + (existing ? 0 : bytes))
      throw Error("Vault capacity");
    const dir = existing ? dest : await mkdtemp(join(target, ".incoming-"));
    try {
      for (const n of paths) {
        const src = join(source, n),
          dst = join(dir, n);
        if (!existing)
          await pipeline(
            createReadStream(src),
            createWriteStream(dst, { flags: "wx", mode: 0o600, flush: true }),
          );
        if (
          !(await lstat(dst)).isFile() ||
          (await hash(src)) !== (await hash(dst))
        )
          throw Error("Replica mismatch");
      }
      if (!existing) await rename(dir, dest);
      done.push({ id, bytes });
    } finally {
      if (!existing) await rm(dir, { recursive: true, force: true });
    }
  }
  return done;
}

// Run with the vault owner's identity only. Keep the latest pair even after a long outage.
export async function retain(target) {
  if (
    (await readFile(join(target, ".storepilot-vault"), "utf8")).trim() !== "v1"
  )
    throw Error("Wrong vault");
  const ids = (await readdir(target)).filter((n) => pair.test(n)).sort();
  for (const id of ids.slice(0, -1)) {
    const dir = join(target, id),
      info = await lstat(dir);
    if (!info.isDirectory() || Date.now() - info.mtimeMs < 30 * 86400000)
      continue;
    if ((await readdir(dir)).sort().join() === files(id).sort().join())
      await rm(dir, { recursive: true });
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const [action, source, target] = process.argv.slice(2);
  try {
    if (action === "retain") await retain(source);
    else if (action === "copy") console.log(await replicate(source, target));
    else throw Error("Use copy SOURCE VAULT or retain VAULT");
  } catch (e) {
    console.error("ALERT storepilot_replication_gap", e.message);
    process.exitCode = 1;
  }
}

import { test } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  writeFile,
  rm,
  utimes,
  readdir,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { replicate, retain } from "./replicate.mjs";
import { capacity, decide, route } from "./slots.mjs";

test("pool budgets include independent workers", () => {
  assert.equal(capacity(100, 2, 2).headroom, 60);
  assert.throws(() => capacity(39, 2, 2));
  assert.throws(() => capacity(100, 3));
});
test("scale thresholds, hysteresis and cooldown", () => {
  assert.equal(decide(1, 10, 60000), 2);
  assert.equal(decide(2, 3, 59999), 2);
  assert.equal(decide(2, 4, 60000), 2);
  assert.equal(decide(2, 3, 60000), 1);
  assert.throws(() => decide(1, NaN, 0));
});
test("reject malformed route before executing Docker", async () => {
  await assert.rejects(route("f".repeat(64), "proj;", [1]));
  await assert.rejects(route("f".repeat(64), "proj", []));
});
test("replica fail-closed, integrity and owner retention", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "replica-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, "source"),
    vault = join(root, "vault");
  await mkdir(source);
  await mkdir(vault);
  const old = "auto-pilot-20260101-000000",
    latest = "auto-pilot-20260102-000000";
  const db = old + ".dump.gpg";
  await writeFile(join(source, db), "abc");
  await assert.rejects(replicate(source, vault, 0));
  await writeFile(join(vault, ".storepilot-vault"), "v1");
  await assert.rejects(replicate(source, vault, 0));
  await writeFile(join(source, old + "-images.tar.gpg"), "xyz");
  await writeFile(join(source, "plaintext.dump"), "ignore");
  await utimes(join(source, db), 1, 1);
  await assert.rejects(replicate(source, vault, 0), /Stale/);
  for (const suffix of [".dump.gpg", "-images.tar.gpg"])
    await writeFile(join(source, latest + suffix), "abc");
  await replicate(source, vault, 0);
  assert.equal((await readdir(vault)).length, 3);
  await writeFile(join(vault, old, db), "bad");
  await assert.rejects(replicate(source, vault, 0), /mismatch/);
  for (const id of [old, latest]) await utimes(join(vault, id), 1, 1);
  await retain(vault);
  assert.deepEqual((await readdir(vault)).sort(), [
    ".storepilot-vault",
    latest,
  ]);
});

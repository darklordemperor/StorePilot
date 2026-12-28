import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { images, passwords, validate } from "./production.mjs";

const env = { PILOT_ORIGIN: "https://pilot.example", PILOT_PORT: "8180" };
for (const key of images) env[key] = "example@sha256:" + "a".repeat(64);
for (const key of passwords) env[key] = randomBytes(32).toString("hex");
test("accepts distinct generated credentials and pinned artifacts", () =>
  validate(env));
for (const [key, value] of [
  ...[...passwords, ...images].map((k) => [k, undefined]),
  ["PILOT_WEB_IMAGE", "web:latest"],
  ["PILOT_PORT", "65536"],
  ["PILOT_PORT", "80"],
  ["PILOT_ORIGIN", "http://pilot.example"],
  ["PILOT_ORIGIN", "https://user:pass@pilot.example"],
  ["PILOT_ORIGIN", "https://pilot.example/app"],
  ["PILOT_APP_PASSWORD", env.PILOT_ADMIN_PASSWORD],
  ["PILOT_BACKUP_PASSWORD", "f".repeat(64)],
  ["PILOT_JWT_SECRET", "sample"],
])
  test("rejects invalid " + key + " without revealing its value", () => {
    assert.throws(
      () => validate({ ...env, [key]: value }),
      (e) => e.message.includes(key) && !e.message.includes(String(value)),
    );
  });

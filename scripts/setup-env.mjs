// Creates .env and nestbackend/.env with random passwords. Existing files are kept.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const secret = (bytes) => randomBytes(bytes).toString("hex");
const read = (path) => readFileSync(new URL(path, root), "utf8");

function fill(text, values) {
  return Object.entries(values).reduce(
    (result, [name, value]) => result.replace(new RegExp(`^${name}=.*$`, "m"), () => `${name}=${value}`),
    text,
  );
}

function create(path, values) {
  if (existsSync(new URL(path, root))) {
    console.log(`Kept the existing ${path}`);
    return;
  }
  writeFileSync(fileURLToPath(new URL(path, root)), fill(read(`${path}.example`), values), { mode: 0o600 });
  console.log(`Created ${path}`);
  if (values.BACKUP_PASSWORD) {
    console.log("Copy BACKUP_PASSWORD from it to a password manager. Backups cannot be read without it");
  }
}

create(".env", {
  POSTGRES_PASSWORD: secret(24),
  JWT_SECRET: secret(48),
  GRAFANA_ADMIN_PASSWORD: secret(12),
  BACKUP_PASSWORD: secret(24),
});
const settings = Object.fromEntries(
  [...read(".env").matchAll(/^([A-Z_]+)=(.*?)\r?$/gm)].map(([, name, value]) => [name, value]),
);
const { POSTGRES_USER: user, POSTGRES_PASSWORD: password, POSTGRES_PORT: port, POSTGRES_DB: database } = settings;
create("nestbackend/.env", {
  DATABASE_URL: `postgresql://${user}:${password}@localhost:${port ?? 5433}/${database}?schema=public`,
  JWT_SECRET: settings.JWT_SECRET,
});

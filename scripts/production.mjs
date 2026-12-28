import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { pathToFileURL } from "node:url";

const root = resolve(import.meta.dirname, "..");
export const images = ["API", "WEB", "POSTGRES", "GATEWAY", "BACKUP"].map(
  (k) => "PILOT_" + k + "_IMAGE",
);
export const passwords = [
  "ADMIN_PASSWORD",
  "APP_PASSWORD",
  "JWT_SECRET",
  "BACKUP_PASSWORD",
].map((k) => "PILOT_" + k);

export function validate(env) {
  for (const key of images) {
    if (!/^[a-z0-9][a-z0-9._:/-]*@sha256:[a-f0-9]{64}$/.test(env[key] ?? ""))
      throw Error("Expected digest for " + key);
  }
  const unique = new Set();
  for (const key of passwords) {
    const value = env[key] ?? "";
    if (
      !/^[a-f0-9]{64}$/.test(value) ||
      new Set(value).size < 10 ||
      unique.has(value)
    )
      throw Error("Invalid or reused " + key);
    unique.add(value);
  }
  let url;
  try {
    url = new URL(env.PILOT_ORIGIN);
  } catch {
    throw Error("Invalid PILOT_ORIGIN");
  }
  if (url.protocol !== "https:" || url.origin !== env.PILOT_ORIGIN)
    throw Error("Expected canonical HTTPS PILOT_ORIGIN");
  if (
    !/^[1-9]\d{3,4}$/.test(env.PILOT_PORT) ||
    +env.PILOT_PORT < 1024 ||
    +env.PILOT_PORT > 65535
  )
    throw Error("Invalid PILOT_PORT");
}

export function docker(args, env = {}, input, expectFailure = false) {
  const childEnv = { ...process.env };
  for (const k of Object.keys(childEnv))
    if (/^(PILOT_|COMPOSE_)/i.test(k)) delete childEnv[k];
  for (const k of [
    ...images,
    ...passwords,
    "PILOT_ORIGIN",
    "PILOT_PORT",
    "PILOT_REDIS_IMAGE",
  ])
    if (env[k]) childEnv[k] = env[k];
  childEnv.COMPOSE_DISABLE_ENV_FILE = "1";
  const r = spawnSync("docker", args, {
    cwd: root,
    env: childEnv,
    encoding: "utf8",
    input,
    timeout: 150000,
    windowsHide: true,
  });
  if (r.error || r.signal || (r.status !== 0) !== expectFailure) {
    let message = r.error?.code ?? r.stderr?.trim().slice(-600) ?? "";
    for (const k of passwords)
      if (env[k]) message = message.replaceAll(env[k], "[redacted]");
    throw Error(
      "Docker " + args[0] + " unexpected result " + r.status + " " + message,
    );
  }
  return r.stdout.trim();
}

export function stack(
  env,
  project = "storepilot-production",
  reliability = false,
) {
  validate(env);
  const prefix = ["compose", "-p", project, "-f", "compose.production.yml"];
  if (reliability) {
    validate({ ...env, PILOT_API_IMAGE: env.PILOT_REDIS_IMAGE });
    prefix.push("-f", "compose.reliability.yml");
  }
  const compose = (args, input, fail) =>
    docker([...prefix, ...args], env, input, fail);
  function preflight() {
    for (const key of reliability ? [...images, "PILOT_REDIS_IMAGE"] : images) {
      const digests = JSON.parse(
        docker([
          "image",
          "inspect",
          env[key],
          "--format",
          "{{json .RepoDigests}}",
        ]),
      );
      if (
        !digests.some((s) => s.endsWith(env[key].slice(env[key].indexOf("@"))))
      )
        throw Error("Image mismatch: " + key);
    }
    compose(["config", "--quiet"]);
  }
  function up() {
    preflight();
    compose([
      "up",
      "-d",
      "--wait",
      "--wait-timeout",
      "120",
      "backend",
      "frontend",
      "backup",
    ]);
    // Nginx resolves the two upstream service names on startup.
    compose([
      "up",
      "-d",
      "--no-deps",
      "--force-recreate",
      "--wait",
      "--wait-timeout",
      "60",
      "gateway",
    ]);
  }
  return { compose, preflight, up };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const [action, file] = process.argv.slice(2);
    if (!file || !["preflight", "up", "status"].includes(action))
      throw Error(
        "Usage: node scripts/production.mjs preflight|up|status <release.env>",
      );
    const release = stack(parseEnv(readFileSync(file, "utf8")));
    if (action === "status") console.log(release.compose(["ps", "--all"]));
    else if (action === "up") {
      release.up();
      console.log("Production services started");
    } else {
      release.preflight();
      console.log("Production preflight passed");
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

import { execFile } from "node:child_process";
import { promisify, parseEnv } from "node:util";
import { readFileSync } from "node:fs";
import { stack } from "./production.mjs";
import { pathToFileURL } from "node:url";

export function capacity(max, replicas, workers = 0) {
  if (
    ![max, replicas, workers].every(Number.isSafeInteger) ||
    replicas < 1 ||
    replicas > 2 ||
    workers < 0
  )
    throw Error("Invalid pool budget");
  const pools = (replicas + workers) * 5;
  if (max - pools < 20) throw Error("Insufficient PostgreSQL headroom");
  return { pools, reserve: 20, headroom: max - pools - 20 };
}
export function decide(count, rps, elapsedMs) {
  if (
    ![1, 2].includes(count) ||
    !Number.isFinite(rps) ||
    rps < 0 ||
    !Number.isFinite(elapsedMs) ||
    elapsedMs < 0
  )
    throw Error("Invalid scale sample");
  if (elapsedMs < 60000) return count;
  return rps >= 10 ? 2 : rps <= 3 ? 1 : count;
}
export async function route(gateway, project, slots) {
  if (
    !/^[a-z0-9][a-z0-9_-]*$/.test(project) ||
    !/^[a-f0-9]{12,64}$/.test(gateway) ||
    !["1", "2", "1,2"].includes(slots.join())
  )
    throw Error("Invalid route");
  const run = async (cmd, input) => {
    const proc = promisify(execFile)(
      "docker",
      ["exec", "-i", gateway, "sh", "-ec", cmd],
      { timeout: 15000, windowsHide: true },
    );
    proc.child.stdin.end(input);
    await proc;
  };
  const pool = (service, port) =>
    slots
      .map(
        (i) => "server " + project + "-" + service + "-" + i + ":" + port + ";",
      )
      .join("\n  ");
  const config = readFileSync(
    new URL("../nginx/storepilot.conf", import.meta.url),
    "utf8",
  )
    .replace("server backend:3001;", pool("backend", 3001))
    .replace("server frontend:3000;", pool("frontend", 3000))
    .replace(
      "listen 80;",
      'listen 80;\n  server_tokens off;\n  add_header X-Pilot-Slot "' +
        slots.join("-") +
        '" always;',
    );
  for (const i of slots) {
    await run(
      "wget -T 3 -qO /dev/null http://" +
        project +
        "-backend-" +
        i +
        ":3001/api/health/ready && wget -T 3 -qO /dev/null http://" +
        project +
        "-frontend-" +
        i +
        ":3000/login",
    );
  }
  await run(
    `cd /etc/nginx/conf.d
mkdir .switch-lock
trap 'rm -f .candidate .previous; rmdir .switch-lock' EXIT
cat > .candidate
cp default.conf .previous
mv .candidate default.conf
if ! nginx -t || ! nginx -s reload; then mv .previous default.conf; exit 1; fi`,
    config,
  );
}

export function resize(c, count) {
  const max = Number(
    c([
      "exec",
      "-T",
      "postgres",
      "psql",
      "-U",
      "pilot_admin",
      "-d",
      "pilot",
      "-Atc",
      "show max_connections",
    ]),
  );
  const budget = capacity(max, count);
  c([
    "up",
    "-d",
    "--no-deps",
    "--no-recreate",
    "--wait",
    "--scale",
    "backend=" + count,
    "--scale",
    "frontend=" + count,
    "backend",
    "frontend",
  ]);
  return budget;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const [file, project, action, ...params] = process.argv.slice(2);
  const { compose: c, preflight } = stack(
    parseEnv(readFileSync(file, "utf8")),
    project,
    true,
  );
  preflight();
  const gateway = c(["ps", "-q", "gateway"]);
  if (action === "route") await route(gateway, project, params);
  else if (action === "stage") {
    if (
      ["backend", "frontend"].some(
        (s) => c(["ps", "-aq", s]).split("\n").filter(Boolean).length !== 1,
      )
    )
      throw Error("Stage requires only slot 1");
    await route(gateway, project, [1]);
    resize(c, 2);
  } else if (action === "scale") {
    const count = c(["ps", "-q", "backend"]).split("\n").filter(Boolean).length;
    const next = decide(count, Number(params[0]), Number(params[1]));
    if (next > count) {
      resize(c, next);
      await route(gateway, project, [1, 2]);
    }
    if (next < count) {
      await route(gateway, project, [1]);
      await new Promise((resolve) => setTimeout(resolve, 32000));
      resize(c, 1);
    }
    console.log({ count, next });
  } else
    throw Error("Expected stage, route SLOT... or scale RPS MS_SINCE_CHANGE");
}

// No host ports, real webhook addresses, SMTP credentials or existing service names.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import assert from "node:assert/strict";

const net = "obs-alerts-" + randomUUID();
const ids = [];
function docker(...args) {
  return execFileSync("docker", args, {
    encoding: "utf8",
    timeout: 60000,
  }).trim();
}
function start(alias, ...args) {
  const id = docker(
    "run",
    "-d",
    "--network",
    net,
    "--network-alias",
    alias,
    ...args,
  );
  ids.push(id);
  return id;
}
const receive = `
require('node:http').createServer((req,res)=>{
 let text='';
 req.on('data',chunk=>text+=chunk);
 req.on('end',()=>{
 const event=JSON.parse(text);
 console.log(event.status,event.groupLabels.alertname);
 res.writeHead(200);res.end();
 });
}).listen(9099,'0.0.0.0');`;
docker("network", "create", "--internal", net);
try {
  const sink = start("sink", "storepilot-obs:local", "node", "-e", receive);
  start(
    "am",
    "--entrypoint",
    "/bin/sh",
    "-v",
    resolve("monitoring/alertmanager-entrypoint.sh") + ":/entry.sh:ro",
    "-e",
    "ALERT_GROUP_WAIT=2s",
    "-e",
    "ALERT_GROUP_INTERVAL=2s",
    "-e",
    "ALERT_WEBHOOK_URL=http://sink:9099",
    "prom/alertmanager:v0.28.1",
    "/entry.sh",
  );
  const client = (code) => docker("exec", sink, "node", "-e", code);
  for (let i = 0; i < 30; i++) {
    if (
      client(
        "fetch('http://am:9093/-/ready').then(r=>console.log(r.ok)).catch(()=>{})",
      ) === "true"
    )
      break;
    await wait(500);
  }
  const send = (end) => {
    const body = ["StorePilotFastBurn", "StorePilotSlowBurn"].map(
      (alertname, i) => ({
        labels: {
          alertname,
          service: "storepilot-api",
          severity: i ? "P2" : "P1",
        },
        startsAt: since,
        endsAt: new Date(Date.now() + (end ? -100 : 60000)).toISOString(),
      }),
    );
    client(
      "fetch('http://am:9093/api/v2/alerts',{method:'POST',headers:{'content-type':'application/json'},body:" +
        JSON.stringify(JSON.stringify(body)) +
        "}).then(r=>{if(!r.ok)process.exit(1)})",
    );
  };
  const since = new Date(Date.now() - 5000).toISOString();
  send(false);
  send(false);
  const logs = () => docker("logs", sink);
  for (let i = 0; i < 35 && !logs().includes("firing"); i++) await wait(1000);
  await wait(3000);
  assert.equal(logs(), "firing StorePilotFastBurn");
  send(true);
  for (let i = 0; i < 15 && !logs().includes("resolved"); i++) await wait(1000);
  assert.deepEqual(logs().split(/\r?\n/), [
    "firing StorePilotFastBurn",
    "resolved StorePilotFastBurn",
  ]);
  console.log(logs());
} finally {
  if (ids.length) docker("rm", "-fv", ...ids);
  docker("network", "rm", net);
}

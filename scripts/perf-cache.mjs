import assert from "node:assert/strict";
import {
  readResource,
  clearResourceCache,
} from "../nextjsfrontend/lib/resource-cache.ts";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const {
  CacheService,
} = require("../nestbackend/dist/src/common/scale/cache.service.js");
delete process.env.REDIS_URL;
const clock = Date.now;
let time = 0;
try {
  Date.now = () => time;
  let calls = 0;
  const cache = new CacheService();
  const load = async () => ++calls;
  await Promise.all(
    Array.from({ length: 20 }, () => cache.getOrSet("stats:s1", 15000, load)),
  );
  assert.equal(calls, 1);
  console.log(
    "20 simultaneous report reads",
    calls,
    "loader calls",
    cache.stats(),
  );
  for (const ttl of [15000, 60000]) {
    cache.clear();
    calls = 0;
    for (let i = 0; i < 10; i++) {
      time = i * 6000;
      await cache.getOrSet("stats:s1", ttl, load);
    }
    console.log("report TTL", ttl, "loads", calls, "hits", 10 - calls);
  }
  for (const path of [
    "/stores",
    "/categories?storeId=one",
    "/products?storeId=one",
    "/statistics?period=week",
  ]) {
    clearResourceCache();
    calls = 0;
    let oldLoads = 0,
      expires = 0;
    for (let i = 0; i < 10; i++) {
      time = i * 31000;
      if (time >= expires) {
        oldLoads++;
        expires = time + 30000;
      }
      await readResource("test-owner", path, load);
    }
    console.log(
      path,
      "old TTL model",
      oldLoads,
      "current loads",
      calls,
      "hits",
      10 - calls,
    );
  }
  calls = 0;
  clearResourceCache();
  for (let i = 0; i < 10; i++) {
    time = i * 1000;
    for (const path of ["/stores", "/categories", "/products", "/statistics"])
      await readResource("owner", path, load);
  }
  console.log("warm reads", 40, "loads", calls, "hit rate", (40 - calls) / 40);
  assert.equal(calls, 4);
} finally {
  Date.now = clock;
  clearResourceCache();
}


// Real isolated L2, with a separate application instance reading the shared value.
const docker = (...args) => require("node:child_process").execFileSync("docker",args,{encoding:"utf8"}).trim();
const id = docker("run","--rm","-d","-p","127.0.0.1::6379","redis:7-alpine");
let stopped=false;
try {
 const port=docker("port",id,"6379/tcp").split(":").pop();
 process.env.REDIS_URL="redis://127.0.0.1:"+port;
 process.env.NODE_ENV="development";
 for(let n=0;n<30;n++){
   if(docker("exec",id,"redis-cli","ping")==="PONG")break;
   await new Promise(resolve=>setTimeout(resolve,100));
 }
 const a=new CacheService(), b=new CacheService();
 let reads=0;
 const load=async()=>++reads;
 const key="stats:store1:branch1";
 assert.equal(await a.getOrSet(key,15000,load),1);
 await a.whenInvalidated();
 assert.equal(await b.getOrSet(key,15000,load),1);
 a.invalidatePrefix("stats:");
 await a.whenInvalidated();
 b.invalidateLocal("stats:");
 assert.equal(await b.getOrSet(key,15000,load),2);
 await b.whenInvalidated();
 docker("stop","-t","1",id);
 stopped=true;
 assert.equal(await b.getOrSet("stats:store2",15000,load),3);
 assert.equal(await b.getOrSet("stats:store2",15000,load),3);
 await b.whenInvalidated();
 console.log("Redis L2 reuse, invalidation and offline fallback passed");
} finally { if(!stopped)docker("stop","-t","1",id); }

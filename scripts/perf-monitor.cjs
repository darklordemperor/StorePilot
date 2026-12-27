// Loaded only by the benchmark subprocesses, sampled once a second.
const { monitorEventLoopDelay } = require("node:perf_hooks");
const { appendFileSync } = require("node:fs");
if (
  process.env.PERF_SAMPLES &&
  /dist[\\/]src[\\/]main\.js$/.test(process.argv[1] || "")
) {
  const lag = monitorEventLoopDelay({ resolution: 2 });
  lag.enable();
  let previous = process.cpuUsage();
  setInterval(() => {
    const current = process.cpuUsage();
    appendFileSync(
      process.env.PERF_SAMPLES,
      JSON.stringify({
        at: Date.now(),
        cpuMs:
          (current.user + current.system - previous.user - previous.system) /
          1000,
        rss: process.memoryUsage().rss,
        lag95: lag.percentile(95) / 1e6,
      }) + "\n",
    );
    lag.reset();
    previous = current;
  }, 1000).unref();
}

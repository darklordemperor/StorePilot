const {
  start,
  stop,
  me,
  login,
  refresh,
  request,
  run,
} = require("./asr-fixture.cjs");
run(async () => {
  for (let i = 0; i < 3; i++) await start(i);
  const first = await login();
  await me(1, first);
  await me(2, first);
  const valid = await login(2);
  await request(2, "logout", { refreshToken: first.refreshToken }, null, 200);
  await refresh(0, first, 401);
  await refresh(1, first, 401);
  await me(1, first, 401);
  await stop(1);
  await me(0, valid);
  await start(1);
  await me(1, valid);
  const rotated = await refresh(1, valid);
  await me(2, rotated);
  await refresh(1, first, 401);
  console.log(
    "Three replicas: cross-node validation, family revocation and rolling restart passed",
  );
}).catch((e) => {
  console.error(
    e.name,
    e.code,
    e.message.slice(0, 80),
    e.stack
      ?.split("\n")
      .filter((l) => l.includes("asr-"))
      .slice(-3),
  );
  process.exitCode = 1;
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect } from './check-boundaries.mjs';

const lib = 'nextjsfrontend/lib/model.ts';
const controller = 'nestbackend/src/orders/orders.controller.ts';
const service = 'nestbackend/src/orders/orders.service.ts';
for (const [path, code] of [
  [lib, 'import type { Client } from "@prisma/client"'],
  [lib, 'export { View } from "@/app/page"'],
  [lib, 'import("../components/header")'],
  [lib, 'require("../../nestbackend/src/main")'],
  [controller, 'import { PrismaService } from "../prisma/prisma.service"'],
  [service, 'import { Page } from "../../../nextjsfrontend/app/page"'],
  [service, 'type C = import("./orders.controller").Controller'],
]) {
  test('reject ' + code, () => assert.equal(inspect(path, code).length, 1));
}

test('allow controller to service, route to library and comments', () => {
  assert.deepEqual(inspect(controller, 'import { Orders } from "./orders.service"'), []);
  assert.deepEqual(inspect('nextjsfrontend/app/page.tsx', 'import { api } from "@/lib/api"'), []);
  assert.deepEqual(inspect(lib, '// require("@prisma/client")'), []);
});

test('invalid syntax cannot pass silently', () => {
  assert.throws(() => inspect(lib, 'const = ;'), /Invalid syntax/);
});

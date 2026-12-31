import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect } from './check-boundaries.mjs';
import { backendGraph } from './backend-boundaries.mjs';

const lib = 'nextjsfrontend/lib/model.ts';
const controller = 'nestbackend/src/orders/orders.controller.ts';
const service = 'nestbackend/src/orders/orders.service.ts';
for (const [path, code] of [
  [lib, 'import type { Client } from "@prisma/client"'],
  [lib, 'export { View } from "@/app/page"'],
  [lib, 'import("../components/header")'],
  [lib, 'require("../../nestbackend/src/main")'],
  [controller, 'import { PrismaService } from "../prisma/prisma.service"'],
  [controller, 'import { PrismaClient } from "../generated/prisma/client.js"'],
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

test('reject hidden feature paths including re-exports and dynamic imports', () => {
  const graph = backendGraph([service, 'nestbackend/src/inventory/private.ts',
    'nestbackend/src/inventory/inventory-domain.service.ts']);
  assert.deepEqual(inspect(service, 'import "./orders.service"; import "../inventory/inventory-domain.service"', graph), []);
  for (const code of ['export * from "../inventory/private.js"', 'import("../inventory/private")',
    'type Secret = import("../inventory/private").Secret']) {
    assert.match(inspect(service, code, graph)[0], /Private backend/);
  }
});

test('reject runtime cycles but allow erased type edges', () => {
  const sibling = 'nestbackend/src/orders/helper.ts';
  const graph = backendGraph([service, sibling]);
  inspect(service, 'import "./helper.js"', graph);
  inspect(sibling, 'import type { A } from "./orders.service"; import { type B } from "./orders.service"', graph);
  assert.deepEqual(graph.failures(), []);
  inspect(sibling, 'require("./orders.service")', graph);
  assert.match(graph.failures()[0], /Runtime cycle: .*helper.*orders.service/);
});

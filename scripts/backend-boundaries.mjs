import { posix } from 'node:path';
import ts from 'typescript';

// Paths are the supported TypeScript surface. Nest exports still govern injection.
const surfaces = {
  activity: 'record-activity',
  'api-keys': 'api-key-scopes.decorator api-keys.service',
  auth: 'active-session current-user.decorator jwt-auth.guard jwt-keyring jwt.strategy roles.decorator roles.guard sign-in-attempts',
  'cash-shifts': 'shift-lock shift-totals',
  common: 'amounts constants/prisma-selects dto/pagination-query.dto filters/api-error-log image-upload.util mutation-context mutation-receipt scale/cache.service scale/job-queue.service scale/outbox.service scale/redis-client scale/redis-subscriber scale/resilience scale/session-metrics store-record.guard tenant-scope timezone user-throttler.guard',
  customers: 'lock-customer-points',
  events: 'events.service',
  'fx-rates': 'fx-rates.service',
  'gift-cards': 'lock-gift-card',
  inventory: 'inventory-domain.service inventory.module stock-levels',
  metrics: 'business payload tracing',
  notifications: 'smtp-client',
  prisma: 'prisma.module prisma.service transaction-retry',
  'promo-codes': 'lock-promo-code promo-codes.service release-promo-code',
  purchasing: 'dto/purchase-order.dto',
  'sales-orders': 'dto/create-sales-order-item.dto lock-sales-order sale-totals',
  statistics: 'branch-performance forecast segments statistics.module statistics.service tax-share',
  supply: 'health',
  webhooks: 'webhooks.module webhooks.service',
};

const validationDtos = new Set([
  'inventory/dto/create-inventory-stock.dto', 'inventory/dto/update-inventory-stock.dto',
  'sales-orders/dto/create-sales-order.dto', 'sales-orders/dto/update-draft-items.dto',
]);

export function privateImport(file, target) {
  const [feature] = target.split('/');
  if (!file.includes('/') || feature === file.split('/')[0] || feature === 'generated') return false;
  if (file === 'common/api-validation' && validationDtos.has(target)) return false;
  return !Object.hasOwn(surfaces, feature) || !surfaces[feature].split(' ').includes(target.slice(feature.length + 1));
}

function typeOnly(node) {
  if (ts.isImportTypeNode(node) || node.isTypeOnly || node.importClause?.isTypeOnly) return true;
  const bindings = node.importClause?.namedBindings ?? node.exportClause;
  return !node.importClause?.name && bindings?.elements?.length > 0 && bindings.elements.every(item => item.isTypeOnly);
}

function cycles(graph) {
  const visited = new Set();
  const active = new Set();
  const failures = [];
  function walk(path) {
    if (active.has(path)) {
      const stack = [...active];
      failures.push('Runtime cycle: ' + [...stack.slice(stack.indexOf(path)), path].join(' -> '));
      return;
    }
    if (visited.has(path)) return;
    visited.add(path);
    active.add(path);
    for (const target of graph.get(path)) walk(target);
    active.delete(path);
  }
  for (const path of graph.keys()) walk(path);
  return failures;
}

export function backendGraph(paths) {
  const prefix = 'nestbackend/src/';
  const graph = new Map(paths.filter(path => path.startsWith(prefix))
    .map(path => [path.slice(prefix.length, -3), new Set()]));
  const features = new Set();
  function observe(path, spec, node) {
    if (!path.startsWith(prefix) || !spec.startsWith('.')) return;
    const file = path.slice(prefix.length, -3);
    const raw = posix.join(posix.dirname(file), spec).replace(/\.[jt]s$/, '');
    const target = graph.has(raw) ? raw : raw + '/index';
    if (!graph.has(target)) return;
    if (!typeOnly(node)) {
      graph.get(file).add(target);
      const from = file.split('/')[0];
      const to = target.split('/')[0];
      if (from !== to && file.includes('/')) features.add(from + ' --> ' + to);
    }
    if (privateImport(file, target)) return 'Private backend import: ' + target;
  }
  return { observe, failures: () => cycles(graph), edges: () => [...features].sort() };
}

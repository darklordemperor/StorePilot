# Backend maintenance guide and change log

## BEQ-01 — Establish a repeatable baseline

Before, review depended on a one-off length scan at e8f610e. After, run `npm.cmd run quality:backend` after Prisma generation. It runs backend-only jscpd, Jest coverage serially and the TypeScript inventory, writing output/beq/inventory.json and inventory.md. Keep the [baseline summary](beq-baseline.json) fixed for BEQ-15. The full JSON lists every file, class and function. Use paths relative to nestbackend/src.

The scanner excludes generated, declaration, test and spec files. It counts physical spans including nested text. Each function starts at one plus loops, ifs, non-default switch cases, catches, ternaries and logical &&, || and ?? operators. Depth counts nested controls including switch and else-if. Nested callbacks have separate decision counts. Ties sort by depth, length and location. These are review signals. Constructor parameter counts approximate dependencies. The earlier 10 long named methods plus a 106-line constructor in metrics/metrics.service.ts explain the 11 below.

TypeScript has strictNullChecks enabled and noImplicitAny disabled. Explicit any counts exclude inferred types. Assertions include as const. jscpd uses 10 lines and 70 tokens, with its own eligible lines and files. Compare its backend result separately from the previous full-stack 0.41%. Coverage follows nestbackend/package.json, excluding modules, generated code, main and tests. No thresholds were lowered.

Baseline tests passed 475/475 across 103 suites and both new metric fixtures passed. The coverage run sampled host CPU every second (137 samples, mean 27.7%, peak 72.6%, minimum available RAM 27.01 GiB). The largest function is getBranchPerformance at 167 lines. Review the shorter supply and metrics functions as well as long services.

### Inventory

- files = 276
- lines = 26023
- classes = 255
- functions = 1579
- filesOver500 = 5
- namedOver100 = 11
- complexityOver15 = 9
- nestingOver4 = 2
- constructorsOver5 = 0
- explicitAny = 0
- assertions = 83
- Duplicate lines = 199 of 25489 (0.78%)
- Unit coverage (lines / branches / functions) = 88.02% / 80.87% / 86.7%

### Top 20 by cyclomatic complexity

| Source | Function | Complexity | Depth | Lines |
| --- | --- | ---: | ---: | ---: |
| supply/health.ts:64 | health | 20 | 3 | 42 |
| supply/planning.ts:43 | analyze | 19 | 2 | 88 |
| metrics/rum.ts:28 | record | 19 | 1 | 24 |
| sales-orders/sales-orders.service.ts:319 | (callback) | 18 | 5 | 119 |
| gift-cards/gift-cards.service.ts:116 | (callback) | 18 | 3 | 67 |
| common/image-upload.util.ts:142 | validateAndStoreImage | 17 | 1 | 96 |
| supply/lead.ts:20 | leadProfile | 16 | 3 | 62 |
| common/filters/api-error-log.ts:64 | readRecent | 16 | 3 | 45 |
| common/mutation-receipt.ts:21 | tenant | 16 | 2 | 57 |
| cash-shifts/shift-totals.ts:65 | calculateShiftTotals | 15 | 5 | 99 |
| common/scale/shared-cache.ts:52 | read | 15 | 2 | 84 |
| products/products.service.ts:243 | update | 15 | 2 | 53 |
| activity/activity.service.ts:20 | findAll | 15 | 1 | 72 |
| purchasing/purchase-orders.service.ts:503 | supplierScorecard | 14 | 3 | 101 |
| statistics/statistics.service.ts:612 | staffPerformance | 14 | 2 | 96 |
| statistics/backtest.ts:43 | backtest | 14 | 2 | 44 |
| promo-codes/promo-codes.service.ts:139 | update | 14 | 1 | 51 |
| common/filters/api-exception.filter.ts:31 | catch | 14 | 1 | 50 |
| sales-orders/edit-sale-draft.ts:15 | editSaleDraft | 13 | 2 | 120 |
| purchasing/purchase-orders.service.ts:180 | (callback) | 13 | 2 | 103 |

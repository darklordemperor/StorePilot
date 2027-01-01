# A day at the register

Mali opens a branch with 500 in the drawer. A customer buys two boxes for 100 each, pays 150 in cash and 50 by card, then brings one box back. Follow the sale through the console, database and end-of-day reports. The numbers are fictional and assume no discounts or tax.

[README](../README.md) · [Architecture diagrams](architecture/README.md) · [Guide index](#guide-index) · [API contract](../nestbackend/openapi.json) · [Effective schema](../nestbackend/prisma/schema.prisma)

## Open the register

Mali signs in through POST /api/auth/login. The [login checks](concepts/login.md) may ask for another factor. The browser keeps the access token in memory and uses a cookie for [refresh](concepts/sessions.md). A role controls available actions and [record ownership](concepts/ownership.md) limits which store's data the user can act on. A manager opens the drawer through POST /api/cash-shifts/open. If an active shift already exists, check that shift before counting the float again.

[![Console components from register to API](architecture/console.svg)](architecture/console.svg)

## Scan, hold or sell

In Sales orders, Mali presses F2 to focus scanning and finds a product by barcode. The [editor](../nextjsfrontend/app/dashboard/sales-orders/new-order-editor.tsx) holds the basket. Saving through POST /api/held-carts lets another register resume it with DELETE /api/held-carts/{id}. A [held cart](concepts/held-carts.md) stores form data. A draft is already an order and may have points or a promotion attached. Neither promises stock.

1. Ctrl+Enter submits the form. The [page](../nextjsfrontend/app/dashboard/sales-orders/page.tsx) sets a busy flag and calls the API with branch, store, lines, payments and an attempt key. It clears the flag even on failure.
2. [POST /api/sales-orders](../nestbackend/src/sales-orders/sales-orders.controller.ts) passes the authenticated user into the service. Empty baskets and nonpositive quantities fail. [Repeated product lines](concepts/repeated-lines.md) contribute to the same stock deduction. The [transaction](../nestbackend/src/sales-orders/sales-orders.service.ts) checks a supplied key, validates branch, customer and catalog, then calculates [discounts and tax](concepts/discounts.md).
3. Completion expands kits, deducts component stock, records SALE movements and updates daily figures. With seven boxes on hand, five remain. An insufficient balance rolls back the order work. A [low-stock job](concepts/reorder.md) can be written in that transaction.
4. After commit a new completion emits SALE_COMPLETED. The page refreshes order data and clears related [browser entries](concepts/browser-cache.md). Open order details to print a receipt. A delayed [live event](concepts/events.md) on a second till does not invalidate the sale.

[![Checkout sequence showing success and rollback](architecture/checkout.svg)](architecture/checkout.svg)

| What Mali sees | What to do |
| --- | --- |
| A timeout after submitting | Check order history. Reuse the [same attempt](concepts/retries.md) for unchanged input. |
| A conflict after changing quantities | Compare the original order before starting another sale. |
| Stock unavailable | Reload balances and change the basket. A draft may also fail at approval. |
| Order visible but alert missing | Inspect the [job queue](concepts/workers.md) and stream. Avoid resubmitting the sale. |

[![Backend transaction, low-stock job and rollback path](architecture/backend.svg)](architecture/backend.svg)

## Return one box and close

A manager selects one unit through POST /api/sales-orders/{id}/refunds. The service locks the sale, validates the [remaining quantity](concepts/refunds.md) and restores stock. Six boxes remain. The order stays COMPLETED while another unit can be returned. Returning the last unit changes it to REFUNDED. A cancellation must account for any amount already returned.

[![Core order and inventory relationships](architecture/records.svg)](architecture/records.svg)

At PATCH /api/cash-shifts/{id}/close, compare counted money with the [expected drawer](concepts/drawer.md). Before any return it should contain 650. If the return pays out 100 in cash, expect 550. A count of 545 leaves a shortage of 5. Check [tender allocation](../nestbackend/src/cash-shifts/shift-totals.ts) and safe drops against the Z-report before a manager or owner records PATCH /api/cash-shifts/{id}/review. Review clears the outstanding alert. [Tax](concepts/tax.md) and [profit](concepts/profit.md) answer different questions from physical cash.

## Replenish the shelf

A manager checks the branch minimum and target, then selects a supplier and raises a purchase order. Staff post delivered quantities to [POST /api/purchase-orders/{id}/receipts](../nestbackend/src/purchasing/purchasing.controller.ts). Each delivery creates linked IN movements and updates [weighted cost](concepts/receiving.md). Reconcile the receipt reference and remaining quantities before retrying. Stock from another branch follows the [transfer](concepts/transfers.md) route instead. If physical stock disagrees, start a [count](concepts/counts.md) and investigate intervening movements.

## Evidence and operating limits

These guides describe the working tree, including local migrations for shift review, archive restoration and held carts. Treat runtime paths as **implemented, runtime unverified** unless a check is recorded in [progress](../PROGRESS.md). The drawings omit secondary relationships and optional services. See [migration history](../nestbackend/prisma/migrations) before assuming an existing database has the current columns.

For an incident, record the route, time and [request reference](concepts/errors.md). Check GET /api/health, then StorePilotBackendDown and StorePilotHighP95Latency. If checkout succeeds but notifications lag, inspect StorePilotJobQueueStuck and StorePilotJobQueueDeadLetters before checking the receiver. The [alert rules](../monitoring/prometheus-alerts.yml) require the logging profile in Compose. Redis, SMTP and external delivery depend on configuration. No live delivery or restore is implied.

For tests, compare [sale service cases](../nestbackend/src/sales-orders/sales-orders.service.spec.ts), [store isolation](../nestbackend/test/store-isolation.e2e-spec.ts), [operations](../nestbackend/test/store-operations.e2e-spec.ts) and the [browser suite](../nextjsfrontend/test/storepilot.browser.test.mjs). Unit doubles isolate decisions. Use disposable PostgreSQL fixtures for HTTP checks and a separate seeded browser database as in [CI](../.github/workflows/ci.yml).


## Guide index

| Area | Questions |
| --- | --- |
| Application | [How does a checkout reach Nest?](concepts/startup.md) · [Why does a register start in Thai?](concepts/preferences.md) |
| Authentication | [Why can a correct password still fail?](concepts/login.md) · [What happens when two tabs refresh?](concepts/sessions.md) |
| Permissions and queries | [Can a manager refund another store’s order?](concepts/ownership.md) · [Can an importer read orders?](concepts/integration-keys.md) · [Why did a customer disappear on page two?](concepts/pagination.md) |
| Dashboard state | [How does a keyboard user find the active screen?](concepts/navigation.md) · [Can an old response replace the next screen?](concepts/resource-state.md) |
| Request security | [Why does a busy terminal get HTTP 429?](concepts/throttling.md) · [How are existing sessions checked during key rotation?](concepts/keyring.md) |
| Account and browser protection | [How long must a locked cashier wait?](concepts/lockout.md) · [Can two tabs use one reset link?](concepts/account-recovery.md) · [What if the authenticator is unavailable?](concepts/second-factor.md) · [Can an owner lock themselves out through user management?](concepts/administration.md) · [Why might the browser block an API connection?](concepts/browser-policy.md) |
| Basket and checkout | [Will a preview create duplicate products?](concepts/catalog.md) · [Can two registers resume one basket?](concepts/held-carts.md) · [When is a sale final?](concepts/checkout.md) · [Did a double click sell twice?](concepts/retries.md) |
| Prices and payments | [How much can points reduce the bill?](concepts/discounts.md) · [What part of a split payment uses stored value?](concepts/gift-cards.md) · [Can a cashier return the same item twice?](concepts/refunds.md) |
| Drafts and receipts | [What happens to split payments after a draft edit?](concepts/draft-payments.md) · [What can someone with a receipt link see?](concepts/digital-receipts.md) |
| Catalog operations | [Where does a product picture go?](concepts/media.md) · [Why does a printed code differ from the label?](concepts/barcodes.md) · [What if the same SKU appears twice?](concepts/repeated-lines.md) · [Can a discontinued product come back?](concepts/archive.md) |
| Stock integrity | [What if two tills sell the last box?](concepts/balances.md) · [Why keep movements beside stock balances?](concepts/ledger.md) · [What if someone sells during a count?](concepts/counts.md) |
| Supply chain | [Does approval move stock?](concepts/transfers.md) · [What if a delivery arrives in two vans?](concepts/receiving.md) · [When should the store hear about low stock?](concepts/reorder.md) |
| Shift and results | [Why did the drawer close short?](concepts/drawer.md) · [Which month gets a late refund?](concepts/tax.md) · [Why is profit below sales less cost?](concepts/profit.md) |
| Reporting | [Can two stores share a reporting currency?](concepts/currency.md) · [Why does midnight change the report?](concepts/dates.md) · [What goes into a downloaded sales file?](concepts/exports.md) |
| Reconciliation and history | [Can an operator compare daily totals without replacing them?](concepts/rebuild.md) · [Does a supplier return reduce profit like damage?](concepts/losses.md) · [Who changed this order?](concepts/activity.md) · [What survives when a cart creator leaves?](concepts/schema.md) |
| PostgreSQL | [How many database connections can a replica use?](concepts/connections.md) · [Will a deadlock repeat the checkout callback?](concepts/conflicts.md) |
| Caches and updates | [Why did the product list change after checkout?](concepts/browser-cache.md) · [Will Redis downtime stop branch reports?](concepts/report-cache.md) · [How does another register learn about a sale?](concepts/events.md) |
| Background delivery | [What happens if a worker crashes?](concepts/workers.md) · [How can a receiver recognize a delivery?](concepts/webhooks.md) · [Why did the owner miss an email?](concepts/digest.md) · [Where did old delivery history go?](concepts/retention.md) |
| Operations | [Which reference should support collect?](concepts/errors.md) · [What does a slow API warning measure?](concepts/alerts.md) · [Which services are optional?](concepts/containers.md) · [How recent is a recoverable copy?](concepts/backups.md) |
| Testing | [How do we check competing registers?](concepts/race-tests.md) · [What does a green build establish?](concepts/quality.md) |

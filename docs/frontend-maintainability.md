# Frontend maintenance guide and change log

Start at the App Router URL under nextjsfrontend/app. Follow a route-local component to its model, then the API client. Place reusable visual primitives in components, cross-route non-UI code in lib and single-feature helpers next to their route. Shared code never imports a page. Run npm.cmd run quality:boundaries to check that direction. Run npm.cmd run test:frontend for pure rules and the browser suite against an isolated seeded database for interactions.

## FEQ-01 — Measure frontend readability with the TypeScript AST

Before, the review had no repeatable inventory. Run node scripts/frontend-readability.mjs from the repository root. [Baseline](feq-baseline.json) at d2bdcc0 covers 132 files, 26,000 physical lines after trimming trailing whitespace, seven files above 500, 64 direct cache clears including 16 full clears. Counts include TS and TSX in app, components and lib. Function spans include nested text. Direct if, loop, case, catch and ternary counts and useState calls belong to the nearest function. These heuristics do not measure cognitive complexity or follow aliases. Prioritize cash shift state (514-line component), checkout retry handling and the 2,230-line API. Translation partitioning waits for FEQ-09.

## FEQ-02 — Organize dashboard presentation by feature

The 782-line Dashboard page owned controls, chart interaction and metric transformation. The page retains resource loading and composition. Follow _overview/period-controls.tsx for filters, metrics.ts for calculations, cards.tsx and rank-panel.tsx for summaries, and charts.tsx for visual and tabular presentation. The private folder adds no URL. TypeScript passed and the boundary check reported zero violations across 414 files.

## FEQ-03 — Separate API transport and domain contracts

Before, lib/api.ts mixed 168 methods, transport and contracts in 2,230 lines. The 47-line public entry now composes nine domain clients. Start at lib/api/client.ts for headers, cache and query serialization. Change a domain request beside its .types.ts contracts. Shared query types live in queries.types.ts. Imports from @/lib/api still work. The catalog batch lookup now references its local catalogApi to avoid a cycle. During migration an AST comparison against the original file found matching method names and bodies (168), alias definitions including private types (139), and helper bodies (4) before and after formatting, normalizing the local catalog reference. Missing type-only auth and finance imports were caught and corrected by a full frontend TypeScript check.

## FEQ-04 — Extract checkout mapping and store-scoped branch selection

Before, checkout assembled the payload inside the React handler and an old branch ID took precedence even when absent from the active store. Now sale-submission.ts maps validated terms and matches an in-memory attempt by serialized sale. Only a changed sale allocates another key, and success clears the attempt. Keys do not survive reloads. shift-branch.ts falls back to the first active branch or disables submission with an empty ID. The UI supplies the active store's filtered branches. Four tests passed with 100% lines, branches and functions in both rule files. The frontend typecheck passed. The sub-second unit process completed between host samples.

## FEQ-05 — Separate shift workflows and product editor components

The open shift form previously retained a branch and draft amount when the owner switched stores. The pre-change production build showed the new branch in the select but submitted the first store's ID and 123. The Playwright test intercepts stores, branches, shift reads and the outgoing request, so the reproduction does not open a real shift. With branch validation and a keyed store boundary, the selected ID and POST now agree, the amount resets to 1000 and old dialogs and reports unmount. Switching stores intentionally discards an unfinished shift form.

Follow use-shift-list.ts for filtering, pagination and events. use-shift-actions.ts coordinates submission and exposes separate form models. The table only invokes user actions. For product editing, follow product-editor.tsx into ProductDetailsFields or ProductRelations. Category management lives with product-catalog.tsx. Dashboard order and stock reads now belong to _overview/operations-feed.tsx.

| Production source | Before | After |
|---|---:|---:|
| Dashboard page lines |782|218|
| Products page lines |741|204|
| Cash shifts page lines |550|78|
| ProductEditor function lines |317|88|
| Longest component in reviewed pages and extractions |514|196|
| Files above 500 lines |7|3|
| Files in app, components and lib |132|165|
| Physical lines |26000|26998|

[After inventory](feq-after-05.json). The largest new shift hook spans 47 lines. The inventory now includes rankings for this review scope. The extra files, type imports and formatting increased total source lines. The existing useProductsModel (351) and useNewOrderModel (346) remain large. FEQ-06 covers state transitions. The 16 full clears remain for FEQ-07. The three remaining files over 500 lines are i18n, CRM and settings.

### Verification on 31 December 2026

Serial watchdog checks waited for ten seconds under 45% CPU and over 12 GiB free. Two preliminary browser attempts were excluded after five consecutive samples at or above 85% CPU. The completed baseline reproduction failed on both ID and amount. The isolated regression passed on the rebuilt app, then the reseeded browser suite passed 41/41 with zero skips. Host CPU averaged 22.3%, peaked at 49.3% and free memory stayed above 26.59 GiB. PostgreSQL was shut down after testing.

npm.cmd run verify passed 475 backend and 42 frontend tests, builds, lint and Compose configuration. Host CPU average/peak 21.8/59.2%, minimum free 21.22 GiB. The existing backend request-logger lint warning remains. Boundary checks found zero violations in 442 files. Repository CPD measured 220 duplicated lines in 52,803 (0.42%). The local browser fixture and mocked store-switch case do not test server authorization across real stores.

## FEQ-06 — Scope drafts and guard outstanding submissions

Before, switching stores reused product and sale state. A slow file read or barcode lookup could repopulate a cleared field. A failed image upload after creation could repeat the create request.

Product and sale workspaces now remount on store change, as CRM already did. Profile identity follows customer ID. Same-store refresh keeps drafts. Replacing a cart or cancelling an image invalidates outstanding results together, while scans in the same cart still accumulate. A synchronous gate covers product, sale and CRM saves through finally. Failed uploads retain the created product ID for retry. Existing sale retry keys remain intact.

Frontend tests 42 → 44 passing, including cancellation and gate retry. TypeScript passed. Added an owner browser journey for switching stores with an unsaved product. Browser results are grouped under FEQ-10.

## FEQ-07 — Share invalidation rules across HTTP, SSE and tabs

Before, successful writes only evicted local sales trends centrally and flushed every peer tab. Fourteen page-level full clears covered products, shifts, stock movements, branches and settings. After, the HTTP client maps successful writes to an allowlisted resource group and the same dependency table as live events. Only that static group crosses tabs. The two remaining explicit full clears belong to auth-provider session transitions. Legacy tabs sending the literal invalidate still trigger a defensive peer reset. Session lists bypass the cache.

Targeted page refreshes remain where mounted views must reread immediately. Tests cover stale pending completion, changed lists and finance totals, unaffected users, session isolation, exact group matching and SSE parity. Frontend 44 → 46 passing, TypeScript passed. Explicit .ts imports let Node run these contracts directly.

## FEQ-08 — Validate cash, quantities and report dates

Before, invalid drawer amounts could be clamped to 0 or 0.01, stock quantities used Number alone and the report compared strings. Three cash fields now share MoneyField. Stock and date inputs use the same native constraints and localized validation mechanism. Shift submission rejects excess precision rather than silently changing cash. Decimal normalization uses digits for half-up rounding. Movement adjustments allow zero, regular movements require positive integer quantities, and date ranges require real calendar dates in order.

Frontend tests 46 → 48 passing with leap day, reversed range, precision, minimum and overflow cases. TypeScript passed. The new browser journey exercises Enter, invalid focus and correction in Thai on mobile and English on desktop.

## FEQ-09 — Split bilingual labels into feature dictionaries

The FEQ-01 translation file had 2,463 lines. The 108-line entry point now composes 18 feature dictionaries and preserves t(), TranslationKey, and existing label maps. A source comparison against FEQ-08 found 1,209 unchanged entries per language and two new shift CSV headers per language. English headers stay compatible. Machine-readable import columns retain their contract.

Use feature plus meaning for new camelCase keys, e.g. shiftOpenedAt for a timestamp and shiftOpenedSuccess for feedback. Keep existing wire codes such as PAYMENT_TOTAL intact. Put both values in one lib/locales file. TypeScript checks each pair, and a test scans all domains for collisions, missing registrations and unequal key sets. Unsupported and missing language values default to Thai. Tests 48 → 49 passing, TypeScript passed.

## FEQ-10 — Enforce reviewed frontend limits and document ownership

The same TypeScript inventory was run against FEQ-01 source at d2bdcc0 and the [current tree](feq-after-10.json). Counts cover app, components and lib. PascalCase TSX functions and useX functions are proxies for components and hooks. Anonymous functions, aliases and runtime complexity require review.

| Metric | FEQ-01 | FEQ-05 | FEQ-10 |
| --- | ---: | ---: | ---: |
| Source files | 132 | 165 | 187 |
| Physical lines | 26,000 | 26,998 | 27,375 |
| Files over 500 lines | 7 | 3 | 2 |
| Explicit cache clears | 64 | 64 | 50 |
| Full clears | 16 | 16 | 2 |

The same size policy found 16 → 12 components over 200 lines and 4 → 4 hooks over 150. The product model grew from 351 to 364 lines to protect upload retry and draft cancellation. These are outstanding refactoring opportunities. [Reviewed exceptions](../scripts/frontend-exceptions.json) record the current maximum and next extraction for each of the 18 remaining cases. Run `npm.cmd run quality:frontend` before pushing. CI rejects new, larger or obsolete exceptions. When a component shrinks, lower its cap or remove it if at the threshold. Include test evidence and a reason for any proposed increase. The route maintainer reviews feature code. Involve the UI maintainer for shared components, the API resource maintainer for wire or cache changes and a bilingual reviewer for new text.

### Worked change — reject invalid opening cash

1. Follow the opening float from `cash-shifts/shift-forms.tsx` into MoneyField and the native input. Preserve its label, Enter behavior and focus. Use invalidMoney in both locales.
2. In `cash-shifts/use-shift-actions.ts`, validate again before calling openCashShift in `lib/api/finance.ts`. Send the selected branch ID and a nonnegative number with at most two decimals. This matches `nestbackend/src/cash-shifts/dto/cash-shift.dto.ts`. Keep the DTO authoritative. A contract change also needs service tests and the OpenAPI check.
3. After POST /cash-shifts/open succeeds, the API client calls notifyResourceMutation. The cash-shifts group drops shift, statistics, finance and activity reads. The action reloads mounted results. Invalid submissions must send nothing.
4. Exercise boundary cases in frontend-workflows.test.mjs, dependencies in frontend-utilities.test.mjs and focus or store switching in storepilot.browser.test.mjs. Use an isolated seeded browser database. Run frontend tests, the size gate, boundaries, verify and browser tests sequentially. Review both CI jobs for the pushed commit.

### Verification record

Local size policy fixtures and inventory passed. Sequential verification on the isolated fixture passed 475 backend tests, 49 frontend tests, lint with the existing backend warning, both production builds and Compose validation. The first attempt stopped during lint on sustained high host CPU. The retry used one logical CPU, sampling once per second for 274 samples, mean 23.8%, peak 78.4%, minimum available RAM 21.77 GiB. Subsecond suites finished between samples.

The local browser run passed seven journeys before the memory guard stopped it at 7.50 GiB available. The isolated database was shut down. Use the [branch workflow history](https://github.com/darklordemperor/StorePilot/actions/workflows/ci.yml?query=branch%3Afeat%2Fphase8-operations-insights) for complete browser, CPD, boundary and recovery results. Acceptance requires both jobs green on the actual push, including the product draft and bilingual validation journeys.

[CI #34](https://github.com/darklordemperor/StorePilot/actions/runs/52924060681) passed the size gate, boundaries, verification and API tests. Browser results were 42/43. The new validation journey pressed Enter as soon as the field appeared, while the submit button could still be disabled pending branch selection. Wait for the enabled submit button in that form. Check focus and localized text separately to report the actual feedback. The corrected value must still pass native validity.

[CI #35](https://github.com/darklordemperor/StorePilot/actions/runs/52926246153) passed the corrected cash journey, but pagination timed out waiting for search and the job stayed open after the last case. A first store lookup could replace the keyed product workspace before the 250 ms search debounce fired. Product, shift and sale workspaces now show a loading state until the first lookup settles. A delayed-store journey checks that the search field waits and the first query reaches the API. The fixture gives its own child servers ten seconds to exit gracefully before forced teardown.

Latest local verification passed again (475 backend, 49 frontend, both builds). The host averaged 21.3% CPU over 582 samples with a transient 100% peak and 16.86 GiB minimum available RAM. The delayed-store test passed, and the pagination test passed after retrying a PostgreSQL connection loss at server startup. The bilingual cash test also passed locally. No application database was used. The updated inventory still has the same 18 exceptions.

[CI #36](https://github.com/darklordemperor/StorePilot/actions/runs/52932222799) passed pagination and the delayed-store regression. The existing skeleton test caught a missing page heading while all GETs were delayed (43/44 passed). StoreWorkspaceLoading now keeps the localized dashboard heading and navigation around table and form placeholders on all three routes. Inputs stay unmounted until the store lookup settles. No browser assertion was removed. The updated inventory covers 187 files with the same 18 exceptions. Final local verify passed with 249 host samples, 29.5% mean CPU, 69.2% peak, 11.29 GiB minimum free RAM.

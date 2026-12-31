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

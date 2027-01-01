# English architecture guide · DOC-01 through DOC-12

## DOC-01 through DOC-06

[Open the guide](README.md) · [Inspect the relationships](model-index.md)

The source baseline was commit `4794748`. The five original architecture illustrations remain available to the existing concept guides. This update adds six standalone SVG diagrams with searchable text, accessible titles and descriptions. It also adds an editable Mermaid ER diagram and links to the implementation. No application, translation, migration or API schema changes are required.

| Task | Before | After |
| --- | --- | --- |
| DOC-01 | README linked the processing overview. | The new entry map separates direct requests, the optional proxy and worker, Redis and PostgreSQL. |
| DOC-02 | The console illustration covered the register. | Two paths show category lookup, cache reuse and refresh after saving. |
| DOC-03 | Checkout diagrams focused on transaction outcomes. | A new sale trace identifies scope checks, replay detection, the transaction and the event after commit. |
| DOC-04 | The existing records image showed selected relationships. | A focused ER view and a schema index connect 59 models and 105 owning relations, including composite keys and nullable links. |
| DOC-05 | The contract and onboarding documents described the checks in prose. | A shared diagram separates export and code generation from the three CI checks. |
| DOC-06 | The category journey lived in tests and implementation files. | A sequence diagram follows the POST and pairs failures with status-specific troubleshooting. |

## Review checklist

Open each SVG in Chromium at its native size and review its README preview. Check text bounds, arrow direction, link targets and the match between the key index and the Prisma schema. Revisit DOC-04 when relations change, DOC-05 when CI changes and DOC-06 when category authorization or response handling changes.

### Verification for DOC-01 through DOC-06

Chromium opened all six SVGs. The first layout check flagged four empty text elements in the ER view. Removing those placeholders left zero text-bound failures. A local check resolved 87 guide and inbound link targets and compared the index with all 59 Prisma primary keys and 105 owning relations. The visual review covered the SVGs. Mermaid rendering depends on the Markdown viewer.

The local resource watchdog stopped repository verification during frontend lint when host CPU reached 99.9% with 8.86 GiB free. Check the branch workflow for the full verification result. The documentation changes do not require a database migration.

## DOC-07 through DOC-12

The baseline was `d9f648c`. The [guide](README.md) grew from six to twelve sections. The repository now has 17 architecture SVG files, up from 11. The original five illustrations and the previous screenshot collection remain available. This update is English only.

| Task | Previous coverage | Added evidence and decisions |
| --- | --- | --- |
| DOC-07 | Category errors mentioned 401 and 403. | Session flow, scope checks and a sales permission matrix explain why a valid login can still be denied. |
| DOC-08 | The transaction guide stopped after a sale. | The stock example follows eight units through a draft, sale, partial return, closure and alternate cancellation paths. |
| DOC-09 | The system map showed runtime boundaries. | The workflow diagram separates security, verification, image builds and the recovery drill from live deployment. |
| DOC-10 | Request troubleshooting stopped at an error reference. | Three telemetry paths and four concrete alert rules connect timing, IDs, logs and sampled traces. |
| DOC-11 | PERF-10 measurements were recorded separately. | Two charts share a 300 ms reference and show that overall and checkout P95 moved differently. No new load test was run. |
| DOC-12 | The README contained older screenshots. | A [12-image gallery](gallery.md) links the original PNGs from [CI run 46](https://github.com/darklordemperor/StorePilot/actions/runs/53124265952), with test context and refresh instructions. |

### Verification for DOC-07 through DOC-12

All six new SVG files opened in Chromium with no text-bound failures. The gallery contains 944,423 bytes of PNGs from the baseline Playwright artifact. They are English test scenarios, not production data. The new workflow and telemetry diagrams are documentation, not captures of live infrastructure.

Local verification passed 525 backend tests across 110 suites and 56 frontend tests, type checks, lint, both builds and Compose configuration. One pre-existing request logger lint warning remains. The serial watchdog sampled host CPU at 24.6% mean and 81.4% peak with a minimum of 22 GiB free RAM.

The local documentation check resolved 179 Markdown references and separately checked HTML image paths. All 12 PNGs matched the extracted artifacts byte for byte. All 12 chart values matched the PERF-10 JSON. The existing key index still covers 59 models and 105 owning relations.

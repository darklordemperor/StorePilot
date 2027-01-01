# English architecture guide · DOC-01 through DOC-06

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

## Verification

Chromium opened all six SVGs. The first layout check flagged four empty text elements in the ER view. Removing those placeholders left zero text-bound failures. A local check resolved 87 guide and inbound link targets and compared the index with all 59 Prisma primary keys and 105 owning relations. The visual review covered the SVGs. Mermaid rendering depends on the Markdown viewer.

The local resource watchdog stopped repository verification during frontend lint when host CPU reached 99.9% with 8.86 GiB free. Check the branch workflow for the full verification result. The documentation changes do not require a database migration.

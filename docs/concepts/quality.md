# What does a green build establish?

[README](../../README.md) · [Walkthrough](../concepts.md) · Reliability and delivery

A passing unit suite can miss a migration or a broken browser form. CI checks coverage, duplication and the OpenAPI snapshot separately.

```mermaid
flowchart TD
    A["Workspace checks"] --> B["PostgreSQL HTTP tests"] --> C["Browser tests"]
```

## Follow the implementation

[ci.yml · L65–80](../../.github/workflows/ci.yml#L65-L80)

```yaml
      - name: Enforce backend test coverage thresholds
        run: npm --workspace nestbackend run test:cov -- --coverageReporters=text-summary

      - name: Generate frontend unit test coverage (LCOV)
        run: npm run test:frontend:cov

      - name: Enforce code duplication threshold (CPD)
        run: npm run lint:cpd

      - name: Verify OpenAPI schema is in sync
        run: npm run openapi:check

      - name: Run PostgreSQL HTTP tests
        env:
          STOREPILOT_TEST_DATABASE_URL: ${{ env.DATABASE_URL }}
        run: npm --workspace nestbackend run test:e2e -- --runInBand
```

The workflow also provisions browser fixtures and runs Playwright. These jobs validate a temporary environment without establishing production availability.

[ci.yml · L82–92](../../.github/workflows/ci.yml#L82-L92)

```yaml
      - name: Install Chromium for browser tests
        run: npx playwright install --with-deps chromium

      - name: Seed the browser test database
        run: npm run db:seed

      - name: Run StorePilot browser tests
        env:
          STOREPILOT_BROWSER_DATABASE_URL: ${{ env.DATABASE_URL }}
          STOREPILOT_BROWSER_ARTIFACTS: output/playwright-ci
        run: npm run test:browser
```

## Check the outcome

Run npm.cmd run openapi:check from the root after generating Prisma. Expect agreement with the committed contract plus local edits. A matching contract cannot prove role enforcement.

Related · [Why does a register start in Thai?](preferences.md)

---

Previous · [How do we check competing registers?](race-tests.md) · Next · [Guide index](../concepts.md)

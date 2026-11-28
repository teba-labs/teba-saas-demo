# Central medical library completion — 28 November 2026

## Scope

This change completes the existing published master catalog in place. It does not create a parallel catalog or modify tenant catalogs, patient records, visits, prices, financial ledgers, branches, memberships, offline queues, or historical archive data.

The primary runtime is Supabase project `hgqwpykeazuzceeiumjg` (`teba-lis-demo`). The change is prepared on Git branch `feature/central-medical-library-2026-11-28`. The historical archive development branch is not a parent and was not modified.

## Existing catalog model

The primary database already contained two published releases:

- Core release: 179 definitions and 356 parameter rows.
- Expanded legacy index: 430 definitions, originally with no parameter rows.

The migration enriches the existing expanded release and fills missing technical metadata across both releases. It does not clone definitions into a third release, so the existing code identity and import behavior remain intact.

## Expected post-migration shape

A transaction-only dry run against the primary schema produced:

| Check | Result |
|---|---:|
| Published master definitions | 609 |
| Master parameter rows | 768 |
| Definitions without a parameter | 0 |
| Numeric parameters without a unit | 0 |
| Numeric parameters without interval guidance | 0 |
| Choice parameters without choices | 0 |
| Definitions without specimen metadata | 0 |
| Definitions without method metadata | 0 |

The migration also removes 19 duplicate parameter-code rows in the older core release, selecting the more structured row and preserving each discarded row in the keeper's `legacy_snapshot`. It also completes six inherited numeric interval gaps across CBC, HOMA-IR, liver profile and urinalysis parameters; HOMA-IR retains a population-specific interpretation note instead of a fabricated universal cutoff. The migration supplies specific suggested adult intervals for common analytes where a broadly used interval can be stated. Where no universal numeric interval is defensible, it stores an explicit assay-/platform-specific interval note and sets `reference_interval_status = local_verification_required`. This prevents false precision while keeping the definition importable and editable. The catalog's `clinical_review_status` is not promoted to `verified`.

Qualitative tests use structured choices (Negative / Positive / Equivocal) where appropriate; morphology, culture and descriptive examinations use text entry. Formula-capable profiles already in the core release remain intact and continue using the existing formula engine.

## Import and tenant-isolation verification

The SQL migration and import function were exercised inside explicit transactions against the primary schema and then rolled back:

- Test1: full published library import simulation — 600 definitions imported, 9 already-present codes skipped, 0 failures.
- Taiba: full published library import simulation — 599 definitions imported, 10 already-present codes skipped, 0 failures.
- All 430 expanded-index entries were included in the full import simulation; all 3 panel entries imported successfully.
- Individual and panel imports were both checked through the existing `import_master_catalog_test` RPC and `tenant_catalog_master_links` model.
- A Test1 local test name and parameter range were changed inside a transaction; the central master name and interval remained unchanged.
- Taiba's employee identity was confirmed not to satisfy the owner predicate required for master import. Existing RLS policies remain tenant-member/tenant-owner scoped.
- All test writes and catalog enrichment in these verification transactions were rolled back. No production tenant data was changed by the dry-run verification.

The importer snapshots the master definition and parameter rows into the tenant-owned catalog. Tenant edits therefore remain local and do not update the central master rows or other tenants.

## Files

- `database/migrations/140_complete_central_medical_library.sql` — idempotent additive enrichment.
- `tests/static/central-medical-library-completion.test.mjs` — static contracts for additive behavior, import compatibility and medical metadata.

## Repository CI

The pull request checks completed successfully on the final head commit:

- Static contract and unit suite: 490 passed, 0 failed.
- Static regression suite: 471 passed, 0 failed.
- JavaScript module syntax checks: passed.
- Browser-only deployment build: passed.
- Responsive contracts: passed.
- Full browser QA: every system page passed responsive viewport checks, keyboard navigation checks, service-worker offline reload and local outbox persistence checks.
- Non-production catalog preview workflow: passed.

## Deployment boundary

This branch does not merge to `main`, apply a permanent production migration, publish GitHub Pages, or change Supabase production data. The migration is included in the pull request for review and later application as part of the approved merge/deployment process.

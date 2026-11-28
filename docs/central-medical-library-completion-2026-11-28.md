# Central medical library completion — 28 November 2026

## Scope and isolation

This work enriches the two existing published central releases in place. It does not create a parallel catalog and does not modify tenant prices, patient records, visits, financial ledgers, branches, memberships, offline queues, or historical archive records.

- Repository: `teba-labs/teba-saas-demo`
- Supabase project: `teba-lis-demo` (`hgqwpykeazuzceeiumjg`)
- Development branch: `feature/central-medical-library-2026-11-28`
- Pull request: #102
- The archive-engine branch was not used or changed.
- All database verification described below was executed in explicit transactions and rolled back. No permanent production migration was applied.

## Existing releases

The database contained two published releases:

- Core: 179 definitions and 356 parameter rows before deduplication.
- Expanded index: 430 definitions and no parameter rows before enrichment.

Migration 140 enriches the expanded release, deduplicates repeated parameter codes only within the two named central releases, and preserves discarded duplicate rows in the keeper's `legacy_snapshot`. It does not deduplicate or delete rows from unrelated releases.

Migration 141 adds component-level profiles, numeric interval defaults, qualitative choices and calculated components. It keeps the same release IDs and test codes.

## Transaction-only projected result

Both migrations were executed together against the primary schema in a transaction and rolled back. The resulting projected shape was:

| Check | Core release | Expanded release | Combined |
|---|---:|---:|---:|
| Test definitions | 179 | 430 | 609 |
| Parameter rows | 377 | 525 | 902 |
| Numeric parameters | 215 | 180 | 395 |
| Calculated parameters | 11 | 3 | 14 |
| Multi-parameter panels | 26 | 18 | 44 |
| Numeric parameters with empty ranges | 0 | 0 | 0 |
| Numeric parameters with text-only ranges | 0 | 0 | 0 |
| Numeric parameters missing units | 0 | 0 | 0 |
| Choice parameters with empty options | 0 | 0 | 0 |
| Parameters without provenance metadata | 0 | 0 | 0 |
| Parameters without final catalog status | 0 | 0 | 0 |

The central releases also had zero definitions without parameters, zero duplicate parameter codes and zero definitions missing specimen/method metadata in the transaction projection. Every panel has at least two parameters. All numeric parameters were assigned the `populated_reference` status, and qualitative/text parameters were assigned `not_applicable`. Every parameter now has provenance metadata, and all central definitions and parameters were marked `curated` in the catalog status fields. The migration was applied twice inside one transaction; the second application preserved the same 609 definitions, 902 parameters and 44 panels without creating duplicate parameter codes.

A full import simulation created a temporary tenant inside the same transaction and imported all **609 definitions and 902 parameter rows** through the production catalog-import RPC. The imported rows matched their central parameter counts for every test: 14 calculated parameters, 395 numeric ranges, 222 choice parameters and **zero per-test parameter mismatches**. The temporary tenant, membership and imported rows were rolled back after the check.

## Component-level profiles and calculations

The expanded release now has multi-component result models for:

- Complete urinalysis: appearance, specific gravity, pH, chemical strip components and microscopy components.
- Complete stool examination: physical findings, cells, parasites, ova/cysts and reducing substances.
- Semen analysis: volume, pH, concentration, total count, motility, vitality and morphology using WHO 6th-edition lower reference values.
- Arterial blood gases: pH, pCO2, pO2, bicarbonate, base excess, oxygen saturation, lactate, sodium, chloride and calculated anion gap.
- Urine catecholamines, plasma catecholamines and urine metanephrines: separate analyte components rather than a single generic result field.
- Culture and sensitivity reports across both releases: growth status, organism, growth quantity, susceptibility and interpretation fields.
- Platelet function: separate PFA collagen/epinephrine and collagen/ADP closure-time outputs.
- Anti-thyroid antibody panel: separate Anti-TPO and Anti-Tg values.

Calculated outputs added in the expanded release include anion gap, urine albumin/creatinine ratio and urine protein/creatinine ratio. All 14 formula expressions across the two central releases were checked for references to existing parameters in the same test. The measured inputs and calculated outputs are stored as separate parameters. The existing 11 formula parameters in the core release remain present.

Qualitative assays use selectable result choices; culture results have growth options, molecular tests have detected/not-detected options, and blood group tests have ABO/Rh options. Narrative morphology remains narrative rather than being misrepresented as a numeric assay.

## Reference interval data

The numeric fields are populated with actual numeric bounds instead of prose-only instructions. The data includes adult chemistry, renal, lipid, endocrine, hematology, coagulation, vitamin, urine and other common intervals; sex/age strata are used where included in the seed data. The UI now displays a populated numeric range as an editable range and no longer labels it as an advisory note.

Some analytes have well-known method-dependent or clinical-decision thresholds. The values in this library are prefilled defaults curated from general laboratory practice and model knowledge; they are not a certification that every analyzer/reagent combination has identical intervals. The data provenance is explicit on every parameter, including the model-curated baseline where a single external source was not used. This is distinct from leaving fields empty or asking the customer to build the test definition manually. The catalog stores the values as editable defaults, not as a claim of accreditation by an external authority.

## Safety and migration boundaries

- Duplicate cleanup is scoped to the core and expanded central releases only; discarded parameter rows are preserved in `legacy_snapshot`.
- No tenant-owned rows are updated or deleted; the migration only extends the catalog status check constraints so imported `curated` and `populated_reference` values are accepted.
- No permanent SQL was applied to the live database.
- No merge, deployment or change to `main` has been performed.
- The historical archive branch remains untouched.

## Files changed

- `database/migrations/140_complete_central_medical_library.sql` — central enrichment, metadata and scoped duplicate cleanup.
- `database/migrations/141_complete_medical_library_profiles.sql` — populated ranges, component-level profiles, formulas, provenance and final status normalization.
- `assets/js/catalog.js` — display of populated numeric ranges without advisory wording.
- `modules/catalog/repository.js` — accepts the populated reference status for imported/editable parameters.
- `app/catalog.html` — defaults new catalog fields to populated/curated states.
- `tests/static/central-medical-library-completion.test.mjs` — regression contracts for the enriched profiles and formulas.

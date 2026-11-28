import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);
const migration = await readFile(new URL('database/migrations/140_complete_central_medical_library.sql', root), 'utf8');
const repository = await readFile(new URL('modules/catalog/repository.js', root), 'utf8');
const formula = await readFile(new URL('modules/catalog/formula-engine.js', root), 'utf8');
const catalogUi = await readFile(new URL('assets/js/catalog.js', root), 'utf8');

test('central medical library enrichment is additive and idempotent', () => {
  assert.match(migration, /taiba-expanded-index-2026\.11\.27-r1/);
  assert.match(migration, /v_missing < 400/);
  assert.match(migration, /not exists\s*\(select 1 from public\.master_catalog_parameters/i);
  assert.match(migration, /to every remaining name-index entry/i);
  assert.match(migration, /master_catalog_parameters/);
  assert.doesNotMatch(migration, /\bdelete\s+from\s+public\.(?:tests_catalog|test_parameters|test_prices|tenants|patients|visits|financial_ledger)/i);
  assert.doesNotMatch(migration, /\b(?:insert|update|delete)\s+into?\s+public\.(?:test_prices|financial_ledger|visits|patients)\b/i);
});

test('duplicate core parameter codes are deduplicated without losing source rows', () => {
  assert.match(migration, /row_number\(\) over/i);
  assert.match(migration, /deduplicated_duplicate_parameter_rows/);
  assert.match(migration, /legacy_snapshot/);
  assert.match(migration, /delete from public\.master_catalog_parameters/i);
  assert.doesNotMatch(migration, /delete from public\.tests_catalog/i);
});

test('every central definition receives method/specimen guidance and a result parameter model', () => {
  assert.match(migration, /'specimen'/);
  assert.match(migration, /'method'/);
  assert.match(migration, /'patient_preparation'/);
  assert.match(migration, /'collection_requirements'/);
  assert.match(migration, /'stability_requirements'/);
  assert.match(migration, /'source_references'/);
  assert.match(migration, /'critical_result_policy'/);
  assert.match(migration, /where not exists\(select 1 from public\.master_catalog_parameters p where p\.master_test_id=m\.id\)/);
});

test('suggested intervals are explicit and never silently promoted to clinical approval', () => {
  assert.match(migration, /local_verification_required/);
  assert.match(migration, /Suggested adult interval only/);
  assert.match(migration, /assay-specific reference interval/);
  assert.match(migration, /needs_review/);
  assert.doesNotMatch(migration, /'verified'\s*,\s*'local_verification_required'/);
});

test('qualitative tests use selectable result values and numeric tests have units and interval guidance', () => {
  assert.match(migration, /'positive_negative'/);
  assert.match(migration, /'ANTI_TPO'/);
  assert.match(migration, /'ANTI_TG'/);
  assert.match(migration, /set test_kind='individual'/);
  assert.match(migration, /'Negative','Positive','Equivocal'/);
  assert.match(migration, /'GFR' then 'mL\/min\/1\.73m2'/);
  assert.match(migration, /'C_PEPTIDE_FASTING','C_PEPTIDE_RANDOM'\) then 'ng\/mL'/);
  assert.match(migration, /when 'HOMA1_IR' then jsonb_build_array/);
  assert.match(migration, /when 'UA_BROAD_CASTS' then jsonb_build_array/);
  assert.match(migration, /'MICROALBUMIN','MICROALBUMIN_24H'/);
  assert.match(migration, /jsonb_build_array\(jsonb_strip_nulls\(jsonb_build_object/);
});

test('existing import flow consumes the enriched published definitions without creating a parallel catalog', () => {
  assert.match(repository, /listMasterCatalogTests/);
  assert.match(repository, /import_master_catalog_test/);
  assert.match(repository, /parameter_count/);
  assert.match(repository, /missing_numeric_ranges/);
  assert.match(formula, /parseFormulaExpression/);
  assert.match(formula, /references/);
  assert.match(catalogUi, /مدى رقمي متاح وقابل للتعديل/);
  assert.match(catalogUi, /إرشاد مرجعي يحتاج تحققًا محليًا/);
});

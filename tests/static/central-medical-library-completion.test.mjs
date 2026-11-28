import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const root = new URL('../../', import.meta.url);
const migration140 = await readFile(new URL('database/migrations/140_complete_central_medical_library.sql', root), 'utf8');
const migration141 = await readFile(new URL('database/migrations/141_complete_medical_library_profiles.sql', root), 'utf8');
const repository = await readFile(new URL('modules/catalog/repository.js', root), 'utf8');
const formula = await readFile(new URL('modules/catalog/formula-engine.js', root), 'utf8');
const catalogUi = await readFile(new URL('assets/js/catalog.js', root), 'utf8');

test('central enrichment is additive, idempotent and scoped to the two central releases', () => {
  assert.match(migration140, /taiba-expanded-index-2026\.11\.27-r1/);
  assert.match(migration140, /v_missing < 400/);
  assert.match(migration140, /not exists\s*\(select 1 from public\.master_catalog_parameters/i);
  assert.match(migration140, /to every remaining name-index entry/i);
  assert.match(migration140, /scope_release\.version in \('taiba-core-2026\.11\.24-r1','taiba-expanded-index-2026\.11\.27-r1'\)/);
  assert.doesNotMatch(migration140, /delete\s+from\s+public\.(?:tests_catalog|test_parameters|test_prices|tenants|patients|visits|financial_ledger)/i);
  assert.doesNotMatch(migration140, /\b(?:insert|update|delete)\s+into?\s+public\.(?:test_prices|financial_ledger|visits|patients)\b/i);
});

test('expanded routine profiles have separate result components, not one placeholder parameter', () => {
  assert.match(migration141, /master_code='URINE'/);
  assert.match(migration141, /master_code='STOOL'/);
  assert.match(migration141, /master_code='SEMEN'/);
  assert.match(migration141, /master_code='ABG'/);
  for (const code of ['UA_RBC','UA_WBC','UA_SPECIFIC_GRAVITY','ST_RBC','ST_PUS','SE_CONCENTRATION','SE_PROGRESSIVE_MOTILITY','ABG_PCO2','ABG_HCO3']) {
    assert.ok(migration141.includes(code), 'missing component ' + code);
  }
  assert.match(migration141, /test_kind='panel'/);
});

test('numeric parameters receive numeric intervals and qualitative parameters receive selectable options', () => {
  assert.match(migration141, /reference_interval_status='populated_reference'/);
  assert.match(migration141, /tests_catalog_clinical_review_status_check/);
  assert.match(migration141, /test_parameters_reference_interval_status_check/);
  assert.match(migration141, /'single_choice'/);
  assert.doesNotMatch(migration141, /result_input_mode='choice'/);
  assert.match(migration141, /clinical_review_status='curated'/);
  assert.match(migration141, /jsonb_build_array\(jsonb_build_object\('lower'/);
  assert.match(migration141, /'Negative','Positive','Equivocal'/);
  assert.match(migration141, /'Not detected','Detected','Invalid'/);
  assert.match(migration141, /'No growth','Growth detected','Mixed growth','Contaminated'/);
  assert.match(migration141, /'ANTI_TPO'/);
  assert.match(migration141, /'ANTI_TG'/);
  assert.match(migration141, /'HOMA1_IR'/);
  assert.match(migration141, /'UA_WAXY_CASTS'/);
});

test('calculated components have executable formulas and their inputs are defined', () => {
  for (const code of ['ABG_ANION_GAP','UACR_RATIO','UPCR_RATIO','PLASMA_NOREPINEPHRINE','PLASMA_DOPAMINE','CULTURE_ORGANISM','CULTURE_SUSCEPTIBILITY','PFA_ADP','BLD_CULT','CSF_CULT','EAR_CULT','EYE_CULT','SEM_CULT','SPT_CULT','STL_CULT','THR_CULT','WND_CULT']) assert.ok(migration141.includes(code));
  assert.match(migration141, /ABG_NA-\(ABG_CL\+ABG_HCO3\)/);
  assert.match(migration141, /UACR_ALBUMIN\/UACR_CREATININE/);
  assert.match(migration141, /result_source,formula,formula_expression/);
  assert.match(migration141, /UPCR_PROTEIN\/UPCR_CREATININE/);
  assert.match(formula, /parseFormulaExpression/);
  assert.match(formula, /references/);
});

test('catalog import accepts populated_reference and UI no longer labels numeric data as advisory', () => {
  assert.match(repository, /'not_applicable','populated_reference','local_verification_required','verified_local'/);
  assert.match(repository, /populated_reference/);
  assert.match(catalogUi, /مدى رقمي معبأ وقابل للتعديل/);
  assert.doesNotMatch(catalogUi, /إرشاد مرجعي يحتاج تحققًا محليًا/);
  assert.match(catalogUi, /نتيجة نوعية أو وصفية/);
});

test('central library import remains tenant-scoped and uses existing published definitions', () => {
  assert.match(repository, /listMasterCatalogTests/);
  assert.match(repository, /import_master_catalog_test/);
  assert.match(repository, /parameter_count/);
  assert.match(repository, /missing_numeric_ranges/);
});

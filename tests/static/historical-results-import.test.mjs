import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { analyzeArchiveSheet, inspectLegacyDate, suggestColumnMapping } from '../../modules/migration/workbook-inspector.js';

test('historical sheet supports repeated wide parameter columns without treating them as duplicate field mappings', () => {
  const headers = ['Patient Name', 'Date', 'Test', 'Hb', 'WBC', 'Unit', 'Range'];
  const mapping = suggestColumnMapping(headers, 'historical_results');
  mapping[3] = { columnIndex: 3, header: 'Hb', fieldKey: 'parameter_columns', confidence: 'manual' };
  mapping[4] = { columnIndex: 4, header: 'WBC', fieldKey: 'parameter_columns', confidence: 'manual' };
  const analysis = analyzeArchiveSheet([
    headers,
    ['Test Patient', '2024-01-02', 'CBC', '12.4', '6.2', 'g/dL', '12-16']
  ], 0, 'historical_results', mapping);
  assert.equal(analysis.missingRequired, 0);
  assert.deepEqual(analysis.records[0].parameter_columns, { Hb: '12.4', WBC: '6.2' });
});

test('ambiguous legacy dates are never silently normalized', () => {
  assert.equal(inspectLegacyDate('01/02/2024').status, 'ambiguous');
  assert.equal(inspectLegacyDate('2024-02-01').isoDate, '2024-02-01');
  assert.equal(inspectLegacyDate('2024-02-01T00:00:00.000Z').isoDate, '2024-02-01');
});

test('historical importer is separate from operational visits and uses tenant/branch idempotency', async () => {
  const repository = await readFile(new URL('../../modules/migration/historical-results-repository.js', import.meta.url), 'utf8');
  const importer = await readFile(new URL('../../assets/js/data-import.js', import.meta.url), 'utf8');
  assert.match(repository, /from\('historical_results'\)/);
  assert.match(repository, /onConflict: 'tenant_id,branch_id,source_record_key'/);
  assert.match(repository, /mapping_signature/);
  assert.match(importer, /sheetMappingSignature/);
  assert.match(repository, /from\('historical_import_batches'\)/);
  assert.doesNotMatch(repository, /storage\.from\('tenant-backups'\)/);
  assert.match(repository, /storage_path: null/);
  assert.match(repository, /sourceStored: false/);
  assert.match(repository, /from\('historical_visits'\)/);
  assert.match(repository, /historical_visit_id: visitIds\.get/);
  assert.match(repository, /from\('historical_visit_tests'\)/);
  assert.match(repository, /historical_visit_test_id: visitTestIds\.get/);
  assert.match(repository, /parameter_names: test\.parameter_names/);
  assert.match(repository, /from\('historical_visit_tests'\)/);
  assert.match(repository, /missing_parameter_names/);
  assert.match(repository, /historical_visit_test_id/);
  assert.match(importer, /missing_parameter_names:test\.missingParameterNames/);
  assert.match(importer, /testsSaved/);
  assert.match(importer, /const visits=await Promise\.all\(validVisitClassification/);
  assert.match(importer, /!prepared\.length&&!visitClassification\.visits\.length/);
  assert.match(repository, /records.length > 100000/);
  assert.match(repository, /client: injectedClient = null/);
  assert.match(repository, /injectedClient \|\| db\(\)/);
  assert.match(repository, /onProgress\?\.\(/);
  assert.match(importer, /progress.processed.toLocaleString/);
  assert.match(importer, /legacy-historical-v2/);
  assert.match(importer, /resolveHistoricalWorkbookSheets/);
  assert.match(importer, /validVisitClassification/);
  assert.match(importer, /مراجعة الأرشيف المترابط من جميع الأوراق/);
  const resolver = await readFile(new URL('../../modules/migration/historical-workbook-resolver.js', import.meta.url), 'utf8');
  assert.match(resolver, /patientsById/);
  assert.match(resolver, /resultsByVisitCode/);
  assert.match(resolver, /orphanResults/);
  const inspector = await readFile(new URL('../../modules/migration/workbook-inspector.js', import.meta.url), 'utf8');
  assert.match(inspector, /parameter_name/);
  assert.match(inspector, /patient_source_id/);
  assert.doesNotMatch(inspector, /raw_payload/);
  assert.doesNotMatch(importer, /raw_original|raw_payload/);
  assert.match(importer, /ambiguousNames\.has\(name\)/);
  assert.match(importer, /row\.parameter_name/);
  const display = await readFile(new URL('../../modules/results/historical-display.js', import.meta.url), 'utf8');
  assert.match(display, /value\.reference_range/);
  assert.match(display, /missing_parameters/);
  assert.match(importer, /confirm\(/);
  assert.match(importer, /source_sheet_name/);
  assert.doesNotMatch(repository, /from\('visits'\)\.insert/);
  assert.doesNotMatch(repository, /from\('financial_ledger'\)\.insert/);
});

test('historical results are opt-in in reception and results screens', async () => {
  const reception = await readFile(new URL('../../app/reception.html', import.meta.url), 'utf8');
  const results = await readFile(new URL('../../app/results-workbench.html', import.meta.url), 'utf8');
  const settings = await readFile(new URL('../../app/settings.html', import.meta.url), 'utf8');
  const resultsScript = await readFile(new URL('../../assets/js/results-workbench.js', import.meta.url), 'utf8');
  assert.match(reception, /patientHistoricalPanel/);
  assert.match(results, /showHistoricalToggle[^>]*type="checkbox"/);
  assert.match(settings, /داتا المعمل القديمة/);
  assert.match(resultsScript, /selectedHistoricalIds/);
  assert.match(resultsScript, /historicalSections/);
  assert.match(resultsScript, /select-historical-report/);
  assert.match(resultsScript, /loadHistoricalComparison/);
  assert.match(resultsScript, /historicalPatientCache/);
  assert.ok(resultsScript.includes("state.tenant.id+':'+state.branch.id+':'+"));
  assert.match(resultsScript, /مطابقة كود التحليل أو اسمه/);
  assert.match(resultsScript, /historicalResultEntries\(row\.result_data\)/);
  assert.match(resultsScript, /data-param-code/);
  assert.match(resultsScript, /مقارنة البارامترات المطابقة/);
  assert.match(resultsScript, /لم تُدخل بعد/);
  const receptionScript = await readFile(new URL('../../assets/js/reception.js', import.meta.url), 'utf8');
  assert.match(reception, /newPatientHistoricalSuggestions/);
  assert.match(receptionScript, /searchPotentialHistoricalRecords/);
  assert.match(receptionScript, /confirmHistoricalPatientLink/);
  assert.match(receptionScript, /هذا السجل يخص نفس الشخص/);
  const visitMigration = await readFile(new URL('../../supabase/migrations/20261128170657_historical_visit_normalization.sql', import.meta.url), 'utf8');
  const linkMigration = await readFile(new URL('../../supabase/migrations/20261128171016_confirm_historical_patient_link.sql', import.meta.url), 'utf8');
  assert.match(visitMigration, /create table if not exists public\.historical_visits/);
  assert.match(visitMigration, /force row level security/i);
  assert.match(linkMigration, /security definer/i);
  assert.match(linkMigration, /private\.can_access_branch/);
  assert.match(linkMigration, /and patient_id is null/);
  assert.match(linkMigration, /grant execute[\s\S]*to authenticated/i);
  const testManifestMigration = await readFile(new URL('../../supabase/migrations/20261128171754_historical_visit_tests.sql', import.meta.url), 'utf8');
  assert.match(testManifestMigration, /create table if not exists public\.historical_visit_tests/);
  assert.match(testManifestMigration, /force row level security/i);
  const parameterManifestMigration = await readFile(new URL('../../supabase/migrations/20261128172111_historical_visit_parameter_manifest.sql', import.meta.url), 'utf8');
  assert.match(parameterManifestMigration, /missing_parameter_names/);
  const timestampMigration = await readFile(new URL('../../supabase/migrations/20261128173306_historical_results_updated_at.sql', import.meta.url), 'utf8');
  assert.match(timestampMigration, /add column if not exists updated_at/);
});

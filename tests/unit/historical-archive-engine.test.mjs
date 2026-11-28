import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { classifyHistoricalVisits } from '../../modules/migration/historical-archive-engine.js';

test('historical visit completeness is grouped by patient name and explicit date only',()=>{
  const result=classifyHistoricalVisits([
    {patient_name:'أحمد علي',result_date:'2024-01-02',test_name:'CBC',test_code:'CBC',result_value:'12',_rowNumber:2},
    {patient_name:'أحمد علي',result_date:'2024-01-02',test_name:'ALT',test_code:'ALT',result_value:'',parameter_columns:{},_rowNumber:3},
    {patient_name:'منى حسن',result_date:'2024-02-03',test_name:'Glucose',test_code:'GLU',result_value:'90',_rowNumber:4},
    {patient_name:'مريض بلا نتيجة',result_date:'2024-02-04',test_name:'TSH',test_code:'TSH',result_value:'',_rowNumber:5},
    {patient_name:'',result_date:'2024-02-04',test_name:'TSH',test_code:'TSH',result_value:'4',_rowNumber:6},
  ]);
  assert.deepEqual(result.counts,{visits:3,complete:1,partial:1,incomplete:1,uncertain:1,duplicates:0,tests:4,results:2});
  assert.equal(result.visits.find(x=>x.patientName==='أحمد علي').status,'partial');
  assert.equal(result.visits.find(x=>x.patientName==='مريض بلا نتيجة').status,'incomplete');
});

test('vertical parameter rows are grouped under one test and partial parameter sets stay partial',()=>{
  const result=classifyHistoricalVisits([
    {patient_name:'ليلى',result_date:'2024-06-01',test_code:'CBC',test_name:'CBC',parameter_name:'Hb',result_value:'12.1',unit:'g/dL'},
    {patient_name:'ليلى',result_date:'2024-06-01',test_code:'CBC',test_name:'CBC',parameter_name:'WBC',result_value:'',unit:'10^9/L'},
  ]);
  assert.equal(result.counts.tests,1);
  assert.equal(result.counts.results,1);
  assert.equal(result.counts.partial,1);
  assert.equal(result.visits[0].missingResults,1);
});

test('blank mapped horizontal parameter cells remain visible as missing values',()=>{
  const result=classifyHistoricalVisits([
    {patient_name:'نور',result_date:'2024-07-01',test_code:'CBC',test_name:'CBC',parameter_columns:{Hb:'12.1',WBC:''}},
  ]);
  assert.equal(result.counts.tests,1);
  assert.equal(result.counts.results,1);
  assert.equal(result.counts.partial,1);
  assert.equal(result.visits[0].missingResults,1);
  assert.deepEqual(result.visits[0].tests[0].missingParameterNames,['WBC']);
});

test('same-name patients with distinct source identifiers never merge into one visit',()=>{
  const result=classifyHistoricalVisits([
    {patient_name:'محمد علي',patient_source_id:'OLD-001',result_date:'2024-08-01',test_code:'CBC',result_value:'12'},
    {patient_name:'محمد علي',patient_source_id:'OLD-002',result_date:'2024-08-01',test_code:'CBC',result_value:'13'},
  ]);
  assert.equal(result.counts.visits,2);
  assert.equal(result.visits[0].patientSourceId,'OLD-001');
  assert.equal(result.visits[1].patientSourceId,'OLD-002');
});

test('distinct legacy visit IDs on the same day stay separate for one patient',()=>{
  const result=classifyHistoricalVisits([
    {patient_name:'محمد علي',patient_source_id:'P-1',source_visit_id:'V-1',result_date:'2024-08-02',test_code:'CBC',result_value:'12'},
    {patient_name:'محمد علي',patient_source_id:'P-1',source_visit_id:'V-2',result_date:'2024-08-02',test_code:'CBC',result_value:'13'},
  ]);
  assert.equal(result.counts.visits,2);
  assert.deepEqual(result.visits.map(x=>x.sourceVisitId),['V-1','V-2']);
});

test('duplicate test rows are counted and not double-counted in visit totals',()=>{
  const row={patient_name:'سارة',result_date:'2024-05-01',test_code:'CBC',result_value:'12'};
  const result=classifyHistoricalVisits([row,{...row}]);
  assert.equal(result.counts.visits,1);
  assert.equal(result.counts.tests,1);
  assert.equal(result.counts.duplicates,1);
});

test('historical importer never uploads workbooks or persists raw source rows',async()=>{
  const repository=await readFile(new URL('../../modules/migration/historical-results-repository.js',import.meta.url),'utf8');
  const importer=await readFile(new URL('../../assets/js/data-import.js',import.meta.url),'utf8');
  assert.equal(repository.includes('.storage.from('),false);
  assert.equal(repository.includes('original_row: row.original_row || {}'),false);
  assert.match(repository,/original_row: \{\}/);
  assert.equal(importer.includes('originalRow'),false);
  assert.equal(importer.includes('raw_original:row.raw_payload'),false);
  assert.match(importer,/legacy-historical-v2/);
});


test('Arabic patient-name normalization removes diacritics and collapses whitespace',()=>{
  const result=classifyHistoricalVisits([
    {patient_name:'أحمد  علي',result_date:'2024-09-01',test_code:'CBC',result_value:'12'},
    {patient_name:'احمد عليَ',result_date:'2024-09-01',test_code:'ALT',result_value:'25'},
  ]);
  assert.equal(result.counts.visits,1);
  assert.equal(result.visits[0].tests.length,2);
});

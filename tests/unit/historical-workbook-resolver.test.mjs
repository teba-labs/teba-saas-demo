import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveHistoricalWorkbookSheets } from '../../modules/migration/historical-workbook-resolver.js';

const makeSheets=({payload='{"Hb":{"value":"12.5","unit":"g/dL","reference_range":"12-16"},"WBC":{"value":7,"unit":"10^9/L"}}',includeResults=true}={})=>[
 {name:'Patients',entityType:'patients',analysis:{records:[{source_id:'P-1',name:'Synthetic Patient'}]},headers:['id','name'],columnMapping:[]},
 {name:'Visits',entityType:'visits',analysis:{records:[{source_id:'V-1',patient_id:'P-1',visit_date:'2024-01-02'}]},headers:['visit_id','patient_id','visit_date'],columnMapping:[]},
 {name:'Visit Tests',entityType:'visit_tests',analysis:{records:[{visit_id:'V-1',test_code:'CBC',test_name:'CBC'}]},headers:['visit_id','test_code','test_name'],columnMapping:[]},
 {name:'Test Results',entityType:'test_results',analysis:{records:includeResults?[{visit_id:'V-1',test_code:'CBC',results_data:payload,created_at:'2024-01-02T10:00:00'}]:[]},headers:['visit_id','test_code','results_data'],columnMapping:[]}
];

test('joins patient, visit, visit test and structured JSON parameters only through exact source IDs',async()=>{
 const result=await resolveHistoricalWorkbookSheets(makeSheets());
 assert.equal(result.ok,true);
 assert.equal(result.summary.includedVisits,1);
 assert.equal(result.summary.includedTests,1);
 assert.equal(result.summary.parsedResultRows,2);
 assert.equal(result.issues.orphanResults,0);
 const headers=result.sheet.headers;
 const nameIndex=headers.indexOf('patient_name');
 const visitIndex=headers.indexOf('source_visit_id');
 const parameterIndex=headers.indexOf('parameter_name');
 const valueIndex=headers.indexOf('result_value');
 const unitIndex=headers.indexOf('unit');
 const rows=result.sheet.rawRows.slice(1);
 assert.ok(rows.every(row=>row[nameIndex]==='Synthetic Patient'));
 assert.ok(rows.every(row=>row[visitIndex]==='V-1'));
 assert.deepEqual(rows.map(row=>row[parameterIndex]),['Hb','WBC']);
 assert.deepEqual(rows.map(row=>row[valueIndex]),['12.5','7']);
 assert.equal(rows[0][unitIndex],'g/dL');
});

test('preserves visits and tests with no result as explicit blank result rows',async()=>{
 const result=await resolveHistoricalWorkbookSheets(makeSheets({includeResults:false}));
 assert.equal(result.summary.includedVisits,1);
 assert.equal(result.summary.includedTests,1);
 assert.equal(result.summary.missingResultTests,1);
 assert.equal(result.sheet.rawRows.length,2);
 assert.equal(result.sheet.rawRows[1][result.sheet.headers.indexOf('result_value')],'');
});

test('does not guess when patient identifiers are duplicated or references are orphaned',async()=>{
 const sheets=makeSheets();
 sheets[0].analysis.records.push({source_id:'P-1',name:'Different Synthetic Patient'});
 sheets[1].analysis.records[0].patient_id='P-MISSING';
 const result=await resolveHistoricalWorkbookSheets(sheets);
 assert.equal(result.summary.includedVisits,0);
 assert.ok(result.issues.ambiguousIds>0);
 assert.ok(result.issues.orphanVisits>0);
 assert.equal(result.sheet.rawRows.length,1);
});

test('rejects malformed result payloads without persisting raw JSON',async()=>{
 const result=await resolveHistoricalWorkbookSheets(makeSheets({payload:'{broken'}));
 assert.equal(result.issues.invalidPayloads,1);
 assert.equal(result.summary.parsedResultRows,0);
 assert.equal(result.sheet.rawRows.length,2);
 assert.equal(result.sheet.rawRows[1][result.sheet.headers.indexOf('result_value')],'');
});

test('accepts a plain scalar result value from a mapped result-data column',async()=>{
 const result=await resolveHistoricalWorkbookSheets(makeSheets({payload:'Positive'}));
 assert.equal(result.summary.parsedResultRows,1);
 assert.equal(result.sheet.rawRows[1][result.sheet.headers.indexOf('result_value')],'Positive');
});

test('requires all related sheets before attempting a cross-sheet archive join',async()=>{
 const result=await resolveHistoricalWorkbookSheets(makeSheets().slice(0,3));
 assert.equal(result.ok,false);
 assert.ok(result.missing.includes('test_results'));
});

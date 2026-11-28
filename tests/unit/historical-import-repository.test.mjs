import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const repositorySource = await readFile(new URL('../../modules/migration/historical-results-repository.js', import.meta.url), 'utf8');
const isolatedSource = repositorySource.replace("import { getSupabaseClient } from '../../core/supabase-client.js';", "const getSupabaseClient = () => { throw new Error('No real client in isolated unit tests'); };");
const isolatedUrl = 'data:text/javascript;base64,' + Buffer.from(isolatedSource).toString('base64');
const { importHistoricalResults } = await import(isolatedUrl);

function fakeClient({failResultUpsertAt=0}={}){
 const state={batch:null,visits:new Map(),tests:new Map(),results:new Map(),resultUpserts:0};
 let visitId=0,testId=0,resultId=0;
 const execute=q=>{
  const filters=q.filters||{};
  if(q.table==='historical_import_batches'&&q.action==='select'){
   const b=state.batch;
   const match=b&&Object.entries(filters).every(([key,value])=>b[key]===value);
   return {data:match?{...b}:null,error:null};
  }
  if(q.table==='historical_import_batches'&&q.action==='insert'){
   state.batch={...q.payload,id:'batch-1'};
   return {data:{id:state.batch.id},error:null};
  }
  if(q.table==='historical_import_batches'&&q.action==='update'){
   if(state.batch)Object.assign(state.batch,q.payload);
   return {data:null,error:null};
  }
  if(q.table==='historical_visits'&&q.action==='upsert'){
   const data=q.payload.map(row=>{
    const old=state.visits.get(row.source_visit_key);
    const saved={...old,...row,id:old?.id||'visit-'+(++visitId)};
    state.visits.set(row.source_visit_key,saved);
    return {id:saved.id,source_visit_key:saved.source_visit_key};
   });
   return {data,error:null};
  }
  if(q.table==='historical_visit_tests'&&q.action==='upsert'){
   const data=q.payload.map(row=>{
    const old=state.tests.get(row.source_test_key);
    const saved={...old,...row,id:old?.id||'test-'+(++testId)};
    state.tests.set(row.source_test_key,saved);
    return {id:saved.id,source_test_key:saved.source_test_key};
   });
   return {data,error:null};
  }
  if(q.table==='historical_results'&&q.action==='upsert'){
   state.resultUpserts++;
   if(failResultUpsertAt&&state.resultUpserts===failResultUpsertAt)return {data:null,error:new Error('synthetic network interruption')};
   const data=[];
   for(const row of q.payload){
    if(state.results.has(row.source_record_key))continue;
    const saved={...row,id:'result-'+(++resultId)};
    state.results.set(row.source_record_key,saved);
    data.push({id:saved.id});
   }
   return {data,error:null};
  }
  if(q.table==='historical_results'&&q.action==='select'&&q.options?.count==='exact'){
   const count=[...state.results.values()].filter(row=>row.import_batch_id===filters.import_batch_id&&row.tenant_id===filters.tenant_id&&row.branch_id===filters.branch_id).length;
   return {data:null,count,error:null};
  }
  throw new Error('Unexpected fake query: '+q.table+' '+q.action);
 };
 const client={from(table){
  const q={table,action:'select',filters:{},payload:null,options:null};
  const builder={
   select(_columns,options){q.options=options||null;return this;},
   eq(key,value){q.filters[key]=value;return this;},
   maybeSingle(){return Promise.resolve(execute(q));},
   single(){return Promise.resolve(execute(q));},
   insert(payload){q.action='insert';q.payload=payload;return this;},
   update(payload){q.action='update';q.payload=payload;return this;},
   upsert(payload,options){q.action='upsert';q.payload=payload; q.upsertOptions=options;return this;},
   order(){return this;},
   limit(){return this;},
   then(resolve,reject){return Promise.resolve(execute(q)).then(resolve,reject);}
  };
  return builder;
 }};
 return {client,state};
}

const makeFixture=(count=205)=>({
 records:Array.from({length:count},(_,i)=>({
  patient_id:null,patient_name_snapshot:'Synthetic Patient '+i,test_code:'T'+i,test_name_snapshot:'Synthetic Test '+i,
  result_date:'2024-01-01',result_data:{format:'legacy-historical-v2',value:String(i)},source_sheet_name:'Sheet1',
  source_row_number:i+2,source_record_key:'result-key-'+i,source_visit_key:'visit-key-'+i,source_test_key:'test-key-'+i
 })),
 visits:Array.from({length:count},(_,i)=>({
  patient_id:null,patient_name_snapshot:'Synthetic Patient '+i,visit_date:'2024-01-01',
  source_visit_key:'visit-key-'+i,completeness_status:'complete',tests_count:1,results_count:1,
  tests:[{test_code:'T'+i,test_name_snapshot:'Synthetic Test '+i,source_test_key:'test-key-'+i,result_status:'complete',parameters_count:1,results_count:1,parameter_names:['Value'],missing_parameter_names:[]}]
 }))
});

test('historical import chunks large data and resumes after an interrupted result batch without duplicates',async()=>{
 const {client,state}=fakeClient({failResultUpsertAt:2});
 const fixture=makeFixture(205);
 const progress=[];
 const args={tenantId:'tenant-test',branchId:'branch-test',userId:'owner-test',file:{name:'synthetic.xlsx'},fileSha256:'synthetic-sha',sheetName:'Sheet1',mappingSignature:'mapping-v1',records:fixture.records,visits:fixture.visits,client,onProgress:value=>progress.push(value)};
 const first=await importHistoricalResults(args);
 assert.equal(first.status,'partial');
 assert.equal(first.inserted,105);
 assert.equal(first.failed,100);
 assert.equal(first.visitsSaved,205);
 assert.equal(first.testsSaved,205);
 assert.equal(state.results.size,105);
 assert.equal(state.batch.storage_path,null);
 assert.equal(progress.length,3);
 const second=await importHistoricalResults(args);
 assert.equal(second.status,'completed');
 assert.equal(second.inserted,100);
 assert.equal(second.skipped,105);
 assert.equal(second.storedTotal,205);
 assert.equal(second.failed,0);
 assert.equal(state.results.size,205);
 assert.equal(state.visits.size,205);
 assert.equal(state.tests.size,205);
 await assert.rejects(()=>importHistoricalResults(args),/سبق استيرادهما بنجاح/);
 assert.equal(state.results.size,205);
});

test('a visit with no result rows is archived as incomplete without creating operational visits or results',async()=>{
 const {client,state}=fakeClient();
 const visit={patient_id:null,patient_name_snapshot:'Synthetic No Result',visit_date:'2024-02-01',source_visit_key:'no-result-visit',completeness_status:'incomplete',tests_count:1,results_count:0,tests:[{test_code:'TSH',test_name_snapshot:'TSH',source_test_key:'no-result-test',result_status:'missing',parameters_count:1,results_count:0,parameter_names:['TSH'],missing_parameter_names:['TSH']}]};
 const result=await importHistoricalResults({tenantId:'tenant-test',branchId:'branch-test',userId:'owner-test',file:{name:'empty-results.xlsx'},fileSha256:'no-result-sha',sheetName:'Sheet1',mappingSignature:'mapping-v1',records:[],visits:[visit],client});
 assert.equal(result.status,'completed');
 assert.equal(result.inserted,0);
 assert.equal(result.visitsSaved,1);
 assert.equal(result.testsSaved,1);
 assert.equal(state.results.size,0);
 assert.equal(state.visits.size,1);
 assert.equal(state.tests.size,1);
});

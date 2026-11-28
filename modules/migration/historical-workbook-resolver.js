const clean=value=>String(value??'').trim();
const yieldToUI=()=>new Promise(resolve=>setTimeout(resolve,0));
const key=value=>clean(value).normalize('NFKC').toLocaleLowerCase('ar').replace(/\s+/g,' ');
const rowsFor=(sheets,type)=>sheets.filter(sheet=>sheet.entityType===type).flatMap(sheet=>(sheet.analysis?.records||[]).map(row=>({...row,_sourceSheet:sheet.name})));
const uniqueMap=async(rows,idField,issues,label)=>{
 const groups=new Map();
 for(let index=0;index<rows.length;index++){const row=rows[index];const id=clean(row[idField]);if(id){const list=groups.get(id)||[];list.push(row);groups.set(id,list);}if(index&&index%1000===0)await yieldToUI();}
 const map=new Map();
 let index=0;for(const [id,list] of groups){if(list.length!==1){issues.ambiguousIds++;if(issues.samples.length<30)issues.samples.push(label+' '+id+' يظهر '+list.length+' مرات');}else map.set(id,list[0]);if(index++&&index%1000===0)await yieldToUI();}
 return map;
};
function unpackPayload(raw){
 let payload=raw;
 if(typeof raw==='string'){try{payload=JSON.parse(raw);}catch{const value=clean(raw);return value&&!/^[\\[{]/.test(value)?{valid:true,rows:[{parameter_name:'',result_value:value,unit:'',reference_range:''}]}:{valid:false,rows:[]};}}
 if(payload===null||payload===undefined)return {valid:false,rows:[]};
 if(typeof payload!=='object'||Array.isArray(payload))return {valid:true,rows:[{parameter_name:'',result_value:clean(payload),unit:'',reference_range:''}]};
 const topValue=payload.value??payload.result??payload.result_value;
 if(topValue!==undefined){
  return {valid:true,rows:[{parameter_name:'',result_value:clean(topValue),unit:clean(payload.unit),reference_range:clean(payload.reference_range??payload.range)}]};
 }
 const nested=payload.parameters??payload.results;
 const source=nested&&typeof nested==='object'&&!Array.isArray(nested)?nested:payload;
 const ignored=new Set(['unit','units','reference_range','referenceRange','range','created_at','result_at','test_code','test_name','format','parameters']);
 const rows=[];
 for(const [name,item] of Object.entries(source)){
  if(ignored.has(name))continue;
  if(item&&typeof item==='object'&&!Array.isArray(item)){
   const value=item.value??item.result??item.result_value;
   rows.push({parameter_name:name,result_value:value==null?'':clean(value),unit:clean(item.unit??item.units??payload.unit),reference_range:clean(item.reference_range??item.referenceRange??item.range??payload.reference_range??payload.range)});
  }else if(item===null||['string','number','boolean'].includes(typeof item)){
   rows.push({parameter_name:name,result_value:item==null?'':clean(item),unit:clean(payload.unit),reference_range:clean(payload.reference_range??payload.range)});
  }
 }
 return rows.length?{valid:true,rows}:{valid:false,rows:[]};
}

export async function resolveHistoricalWorkbookSheets(sheets=[]){
 const required=['patients','visits','visit_tests','test_results'];
 const types=new Set((sheets||[]).map(sheet=>sheet.entityType));
 const missing=required.filter(type=>!types.has(type));
 if(missing.length)return {ok:false,error:'يلزم تحديد أوراق المرضى والزيارات وتحاليل الزيارة ونتائج التحاليل وربط أعمدتها قبل الدمج.',missing};
 const issues={ambiguousIds:0,orphanVisits:0,orphanVisitTests:0,orphanResults:0,invalidPayloads:0,unresolvedDates:0,samples:[]};
 const patients=rowsFor(sheets,'patients'),visits=rowsFor(sheets,'visits'),visitTests=rowsFor(sheets,'visit_tests'),testResults=rowsFor(sheets,'test_results');
 await yieldToUI();
 const patientsById=await uniqueMap(patients,'source_id',issues,'كود مريض مكرر');
 const visitsById=await uniqueMap(visits,'source_id',issues,'كود زيارة مكرر');
 const testGroups=new Map();
 for(let index=0;index<visitTests.length;index++){
  const row=visitTests[index];
  const visitId=clean(row.visit_id),testCode=clean(row.test_code);
  if(!visitId||!testCode){issues.orphanVisitTests++;continue;}
  const composite=visitId+'|'+key(testCode),list=testGroups.get(composite)||[];
  list.push(row);testGroups.set(composite,list);
  if(index&&index%1000===0)await yieldToUI();
 }
 const testsByVisitCode=new Map();
 let testGroupIndex=0;for(const [composite,list] of testGroups){if(list.length!==1){issues.ambiguousIds++;if(issues.samples.length<30)issues.samples.push('تحليل مكرر داخل الزيارة: '+composite);}else testsByVisitCode.set(composite,list[0]);if(testGroupIndex++&&testGroupIndex%1000===0)await yieldToUI();}
 const resultsByVisitCode=new Map();
 for(let index=0;index<testResults.length;index++){
  const row=testResults[index];
  const composite=clean(row.visit_id)+'|'+key(row.test_code);
  const list=resultsByVisitCode.get(composite)||[];list.push(row);resultsByVisitCode.set(composite,list);
  if(index&&index%1000===0)await yieldToUI();
 }
 for(const composite of resultsByVisitCode.keys()){if(!testsByVisitCode.has(composite)){issues.orphanResults++;if(issues.samples.length<30)issues.samples.push('نتيجة بلا تحليل زيارة مطابق: '+composite);}}
 const headers=['patient_name','patient_source_id','source_visit_id','result_date','test_name','test_code','result_value','parameter_name','unit','reference_range','result_at','source_sheet_name','source_row_number'];
 const fieldKeys=headers.slice();
 const rawRows=[headers];
 let includedVisits=0,includedTests=0,missingResultTests=0,parsedResultRows=0;
 const seenVisits=new Set();
 let testIndex=0;for(const [composite,test] of testsByVisitCode){
  const visitId=clean(test.visit_id),visit=visitsById.get(visitId);
  if(!visit){issues.orphanVisitTests++;if(issues.samples.length<30)issues.samples.push('تحليل بلا زيارة مطابقة: '+composite);continue;}
  const patient=patientsById.get(clean(visit.patient_id));
  if(!patient||!clean(patient.name)){issues.orphanVisits++;if(issues.samples.length<30)issues.samples.push('زيارة بلا مريض مطابق: '+visitId);continue;}
  const date=clean(visit.visit_date);
  if(!date){issues.unresolvedDates++;continue;}
  const sourceVisitId=clean(visit.source_id);
  const visitKey=sourceVisitId||visitId;
  if(!seenVisits.has(visitKey)){seenVisits.add(visitKey);includedVisits++;}
  includedTests++;
  const results=resultsByVisitCode.get(composite)||[];
  const append=(result,sourceSheet,sourceRow)=>{
   rawRows.push([
    patient.name,clean(patient.source_id),sourceVisitId,date,
    clean(test.test_name||test.test_code),clean(test.test_code),
    result.result_value??'',result.parameter_name||'',result.unit||'',result.reference_range||'',
    result.result_at||'',sourceSheet||test._sourceSheet||'',sourceRow||test._rowNumber||''
   ]);
  };
  if(!results.length){
   missingResultTests++;
   append({result_value:'',parameter_name:''},test._sourceSheet,test._rowNumber);
   continue;
  }
  let testHasParsedValue=false;
  for(const resultRow of results){
   const parsed=unpackPayload(resultRow.results_data);
   if(!parsed.valid){issues.invalidPayloads++;if(issues.samples.length<30)issues.samples.push('نتيجة غير قابلة للفهم في صف '+resultRow._rowNumber+' من '+resultRow._sourceSheet);continue;}
   for(const result of parsed.rows){append({...result,result_at:resultRow.created_at},resultRow._sourceSheet,resultRow._rowNumber);if(clean(result.result_value))testHasParsedValue=true;parsedResultRows++;}
  }
  if(!testHasParsedValue){
   missingResultTests++;
   append({result_value:'',parameter_name:''},test._sourceSheet,test._rowNumber);
  }
  if(testIndex++&&testIndex%500===0)await yieldToUI();
 }
 const mapping=fieldKeys.map((fieldKey,columnIndex)=>({columnIndex,header:headers[columnIndex],fieldKey,confidence:'manual'}));
 const virtualSheet={
  name:'الأرشيف المترابط من عدة أوراق',entityType:'historical_results',headers,rawRows,
  headerRowIndex:0,rowCount:rawRows.length-1,columnMapping:mapping,
  sourceSheets:sheets.filter(sheet=>required.includes(sheet.entityType)).map(sheet=>({name:sheet.name,entityType:sheet.entityType,headerSignature:sheet.headerSignature||sheet.headers,columnMapping:sheet.columnMapping})),
  preflightWarnings:issues,
  preflightSummary:{sourceSheets:required.length,patients:patients.length,visits:visits.length,visitTests:visitTests.length,testResults:testResults.length,includedVisits,includedTests,missingResultTests,parsedResultRows}
 };
 return {ok:true,sheet:virtualSheet,issues,summary:virtualSheet.preflightSummary};
}

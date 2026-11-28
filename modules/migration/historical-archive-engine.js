const normalizeName=value=>String(value??'').normalize('NFKC').toLocaleLowerCase('ar').replace(/[\\u064B-\\u065F\\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/[ىي]/g,'ي').replace(/\\s+/g,' ').trim();
const hasResult=row=>String(row?.result_value??'').trim()!=='' || (String(row?.parameter_name??'').trim()!=='' && String(row?.result_value??'').trim()!=='') || Object.values(row?.parameter_columns||{}).some(value=>String(value??'').trim()!=='');

export function classifyHistoricalVisits(records=[]){
  const groups=new Map();let uncertainRows=0,duplicateRows=0;
  for(const row of records||[]){
    const name=String(row?.patient_name??'').trim(),date=String(row?.result_date??'').trim();
    const test=String(row?.test_code||row?.test_name||'').trim();
    if(!name||!date||!test){uncertainRows++;continue;}
    const patientSourceId=String(row?.patient_source_id??'').trim();
    const sourceVisitId=String(row?.source_visit_id??'').trim();
    const identity=sourceVisitId?'visit:'+normalizeName(sourceVisitId):patientSourceId?'source:'+normalizeName(patientSourceId):'name:'+normalizeName(name);
    const key=identity+'|'+date;
    const group=groups.get(key)||{patientName:name,patientSourceId:patientSourceId||null,sourceVisitId:sourceVisitId||null,visitDate:date,tests:new Map(),_seen:new Set()};
    const signature=normalizeName(test)+'|'+normalizeName(row?.parameter_name||'')+'|'+JSON.stringify(row?.parameter_columns||{})+'|'+String(row?.result_value??'').trim()+'|'+String(row?.unit??'')+'|'+String(row?.reference_range??'');
    if(group._seen.has(signature)){duplicateRows++;continue;}
    group._seen.add(signature);
    const testKey=normalizeName(test);
    const testRecord=group.tests.get(testKey)||{testCode:String(row?.test_code||row?.test_name||'LEGACY-UNKNOWN'),testName:String(row?.test_name||row?.test_code||'تحليل غير مسمى'),hasResult:false,parameterCount:0,resultsCount:0,parameterNames:new Set(),missingParameterNames:new Set(),rows:[]};
    const parameterCount=String(row?.parameter_name||'').trim()?1:Object.keys(row?.parameter_columns||{}).length||1;
    const parameterValues=Object.values(row?.parameter_columns||{});
    const resultCount=String(row?.parameter_name||'').trim()?(hasResult(row)?1:0):parameterValues.length?parameterValues.filter(value=>String(value??'').trim()!=='').length:(hasResult(row)?1:0);
    testRecord.parameterCount+=parameterCount;
    testRecord.resultsCount+=resultCount;
    testRecord.hasResult=testRecord.hasResult||hasResult(row);
    if(String(row?.parameter_name||'').trim()){const name=String(row.parameter_name).trim();testRecord.parameterNames.add(name);if(!hasResult(row))testRecord.missingParameterNames.add(name);}
    for(const [name,value] of Object.entries(row?.parameter_columns||{})){testRecord.parameterNames.add(name);if(!String(value??'').trim())testRecord.missingParameterNames.add(name);}
    testRecord.rows.push(row?._rowNumber??null);
    group.tests.set(testKey,testRecord);
    groups.set(key,group);
  }
  const visits=[...groups.values()].map(group=>{
    const tests=[...group.tests.values()].map(test=>({...test,parameterNames:[...test.parameterNames],missingParameterNames:[...test.missingParameterNames]})),total=tests.length,withResults=tests.filter(test=>test.hasResult).length;
    const missingResults=tests.reduce((n,test)=>n+Math.max(0,test.parameterCount-test.resultsCount),0);
    const status=withResults===0?'incomplete':withResults<total||missingResults>0?'partial':'complete';
    return {patientName:group.patientName,patientSourceId:group.patientSourceId,sourceVisitId:group.sourceVisitId,visitDate:group.visitDate,totalTests:total,testsWithResults:withResults,missingResults,status,tests};
  }).sort((a,b)=>a.visitDate.localeCompare(b.visitDate)||a.patientName.localeCompare(b.patientName,'ar'));
  return {visits,counts:{visits:visits.length,complete:visits.filter(x=>x.status==='complete').length,partial:visits.filter(x=>x.status==='partial').length,incomplete:visits.filter(x=>x.status==='incomplete').length,uncertain:uncertainRows,duplicates:duplicateRows,tests:visits.reduce((n,x)=>n+x.totalTests,0),results:visits.reduce((n,x)=>n+x.tests.reduce((m,t)=>m+t.resultsCount,0),0)}};
}

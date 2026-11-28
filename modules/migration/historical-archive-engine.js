const normalizeName=value=>String(value??'').normalize('NFKC').toLocaleLowerCase('ar').replace(/[\\u064B-\\u065F\\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/[ىي]/g,'ي').replace(/\\s+/g,' ').trim();
const hasResult=row=>String(row?.result_value??'').trim()!=='' || (String(row?.parameter_name??'').trim()!=='' && String(row?.result_value??'').trim()!=='') || Object.values(row?.parameter_columns||{}).some(value=>String(value??'').trim()!=='');

export function classifyHistoricalVisits(records=[]){
  const groups=new Map();let uncertainRows=0,duplicateRows=0;
  for(const row of records||[]){
    const name=String(row?.patient_name??'').trim(),date=String(row?.result_date??'').trim();
    const test=String(row?.test_code||row?.test_name||'').trim();
    if(!name||!date||!test){uncertainRows++;continue;}
    const key=normalizeName(name)+'|'+date;
    const group=groups.get(key)||{patientName:name,visitDate:date,tests:[],_seen:new Set()};
    const signature=normalizeName(test)+'|'+normalizeName(row?.parameter_name||'')+'|'+JSON.stringify(row?.parameter_columns||{})+'|'+String(row?.result_value??'').trim()+'|'+String(row?.unit??'')+'|'+String(row?.reference_range??'');
    if(group._seen.has(signature)){duplicateRows++;continue;}
    group._seen.add(signature);
    group.tests.push({testName:String(row?.test_name||row?.test_code||'تحليل غير مسمى'),hasResult:hasResult(row),rowNumber:row?._rowNumber??null});
    groups.set(key,group);
  }
  const visits=[...groups.values()].map(group=>{
    const total=group.tests.length,withResults=group.tests.filter(test=>test.hasResult).length;
    const status=withResults===0?'incomplete':withResults<total?'partial':'complete';
    return {patientName:group.patientName,visitDate:group.visitDate,totalTests:total,testsWithResults:withResults,missingResults:total-withResults,status,tests:group.tests};
  }).sort((a,b)=>a.visitDate.localeCompare(b.visitDate)||a.patientName.localeCompare(b.patientName,'ar'));
  return {visits,counts:{visits:visits.length,complete:visits.filter(x=>x.status==='complete').length,partial:visits.filter(x=>x.status==='partial').length,incomplete:visits.filter(x=>x.status==='incomplete').length,uncertain:uncertainRows,duplicates:duplicateRows,tests:visits.reduce((n,x)=>n+x.totalTests,0),results:visits.reduce((n,x)=>n+x.testsWithResults,0)}};
}

import {isFinancialImportRowImportable} from '../../modules/dashboard/financial-import-validation.js';
import {FINANCIAL_FIELDS,suggestFinancialMapping,detectFinancialHeader,analyzeFinancialWorkbook,classifyFinancialSheet,preferPendingFinancialRows,analyzeFinancialRows,buildGenericHistoricalReport} from '../../modules/dashboard/financial-import-engine.js';
import {createOwnerFinancialBatch,listOwnerFinancialBatches,listOwnerFinancialRows,getOwnerDashboardSources,saveOwnerDashboardSources,saveOwnerMonthApproval,listOwnerMonthApprovals,activateOwnerFinancialPeriod} from '../../dashboard/owner-financial-repository.js';
const $=id=>document.getElementById(id);
const money=v=>Number(v||0).toLocaleString('ar-EG',{maximumFractionDigits:2})+' ج.م';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let tenantId=null,branches=[],file=null,workbook=null,activeSheet=null,preparedRows=[],sources={},analysis=null,pendingApproval=null;
let queuedFiles=[],queuedFileIndex=0,queuedSheetProcessed=new Set(),pendingYearApproval=null,pendingWorkbookScan=null,pendingWorkbookApproval=null,manualSheetMappings={};
const metricChoices=[['revenue','الإيرادات / المبيعات'],['collections','التحصيل النقدي'],['expenses','المصروفات'],['cases','عدد الحالات / الزيارات'],['discounts','الخصومات'],['tests','حركة التحاليل'],['other','بنود أخرى']];
function invalidateApproval(){pendingApproval=null;pendingYearApproval=null;const button=$('ownerFinancialApprove');if(button)button.disabled=true;const yearButton=$('ownerFinancialYearApprove');if(yearButton)yearButton.disabled=true;const yearReview=$('ownerFinancialYearReview');if(yearReview)yearReview.replaceChildren();}
function note(message,error=false){const n=$('ownerFinancialNotice');if(n){n.textContent=message;n.className='notice show'+(error?' error':'');}}
function element(tag,txt){const n=document.createElement(tag);if(txt!==undefined)n.textContent=String(txt);return n;}

function branchOptions(){return [{value:'',label:'غير محدد / إجمالي'} ,...branches.map(b=>({value:b.id,label:b.name}))];}
function queueProgress(){const n=$('ownerFinancialQueueProgress');if(!n)return;n.textContent=queuedFiles.length?`ملفات ${queuedFileIndex+1}/${queuedFiles.length} · الورقة ${Math.max(1,queuedSheetProcessed.size+1)}/${workbook?.SheetNames?.length||1} · افحص الملف بالكامل ثم استورد كل الشيتات المفهومة.`:'ارفع الملف مرة واحدة؛ سيتم فحص جميع الشيتات تلقائيًا.';}
async function loadQueuedFile(index){invalidateApproval();const next=queuedFiles[index];if(!next)throw new Error('لا يوجد ملف للتحميل.');if(next.size>100*1024*1024)throw new Error('الحد الأقصى للملف الواحد 100 ميجابايت: '+next.name);const ext=next.name.split('.').pop().toLowerCase();if(!['xlsx','xls','xlsm','ods','csv','tsv'].includes(ext))throw new Error('صيغة غير مدعومة: '+next.name);file=next;queuedFileIndex=index;queuedSheetProcessed=new Set();manualSheetMappings={};pendingWorkbookScan=null;pendingWorkbookApproval=null;workbook=XLSX.read(await file.arrayBuffer(),{type:'array',cellDates:true,bookVBA:false});const select=$('ownerFinancialSheet');select.replaceChildren(...workbook.SheetNames.map(n=>new Option(n,n)));activeSheet=select.value;queueProgress();renderMapping();scanEntireWorkbook();note('تم فتح '+file.name+' · تم فحص كل الشيتات تلقائيًا.');}
async function advanceQueuedImport(){if(activeSheet)queuedSheetProcessed.add(activeSheet);const nextSheet=workbook?.SheetNames?.find(name=>!queuedSheetProcessed.has(name));if(nextSheet){activeSheet=nextSheet;$('ownerFinancialSheet').value=nextSheet;queueProgress();renderMapping();note('الورقة التالية: '+nextSheet+'. راجعها قبل الاستيراد.');return;}if(queuedFileIndex+1<queuedFiles.length){await loadQueuedFile(queuedFileIndex+1);return;}queuedFiles=[];queuedFileIndex=0;queuedSheetProcessed=new Set();file=null;workbook=null;activeSheet=null;$('ownerFinancialFile').value='';$('ownerFinancialMapping').replaceChildren();$('ownerFinancialValidation').replaceChildren();queueProgress();note('اكتمل المرور على الملفات والأوراق المختارة.');await refreshOwnerFinancialArchive();}
function scanEntireWorkbook(){
 if(!workbook||!file)throw new Error('افتح ملفًا أولًا.');
 const sheets={};
 for(const name of workbook.SheetNames){sheets[name]={__matrix:XLSX.utils.sheet_to_json(workbook.Sheets[name],{header:1,defval:'',raw:false})};}
 const scan=analyzeFinancialWorkbook({SheetNames:workbook.SheetNames,Sheets:sheets});
 for(const [sheetName,mapping] of Object.entries(manualSheetMappings)){
  const target=scan.sheets.find(item=>item.name===sheetName),matrix=sheets[sheetName]?.__matrix,header=detectFinancialHeader(matrix||[]);
  if(!target||!header)continue;
  const headers=header.row.map(value=>String(value??'')),rows=(matrix||[]).slice(header.index+1);
  target.mapping=mapping;target.analysis=analyzeFinancialRows({headers,rows,mapping,rowOffset:header.index+1});target.classification=classifyFinancialSheet({headers,mapping,rows});target.ready=target.analysis.ready;
  const dates=target.analysis.records.map(row=>row.period_date).filter(Boolean).sort();target.periodStart=dates[0]||null;target.periodEnd=dates.at(-1)||null;
}
scan.records=scan.sheets.flatMap(item=>item.analysis?.records||[]);
const allDates=scan.records.map(row=>row.period_date).filter(Boolean).sort();
scan.summary={...scan.summary,records:scan.records.length,issues:scan.sheets.reduce((n,x)=>n+(x.analysis?.issueCount||0),0),invalidNumbers:scan.sheets.reduce((n,x)=>n+(x.analysis?.invalidNumbers||0),0),duplicates:scan.sheets.reduce((n,x)=>n+(x.analysis?.duplicateRows||0),0),aggregates:scan.sheets.reduce((n,x)=>n+(x.analysis?.aggregateRows||0),0),periodStart:allDates[0]||null,periodEnd:allDates.at(-1)||null};
pendingWorkbookScan={...scan,fileName:file.name};
 const s=scan.summary,period=s.periodStart?(s.periodStart+' إلى '+s.periodEnd):'لم يتم اكتشاف تواريخ';
 const rows=scan.sheets.map(x=>'<tr><td>'+esc(x.name)+'</td><td>'+esc(x.classification?.label||x.label)+'</td><td>'+Number(x.rows||0)+'</td><td>'+Number(x.analysis?.records?.length||0)+'</td><td>'+Number(x.analysis?.issueCount||0)+'</td><td>'+esc(x.periodStart?x.periodStart+' — '+x.periodEnd:'—')+'</td></tr>').join('');
 const issueDetails=scan.sheets.map(sheet=>{const issues=sheet.analysis?.issues||[];return issues.length?'<details><summary>'+esc(sheet.name)+' · '+issues.length+' ملاحظة</summary><ul>'+issues.slice(0,40).map(item=>'<li>صف '+Number(item.row)+': '+esc(item.message)+'</li>').join('')+'</ul></details>':'';}).join('');
 const report=element('div');report.className='validationPanel';
 report.innerHTML='<h3>نتيجة فحص الملف بالكامل</h3><div class="history-analysis-kpis"><article><span>الشيتات</span><strong>'+s.sheetCount+'</strong></article><article><span>الصفوف المستخرجة</span><strong>'+s.records+'</strong></article><article><span>المشكلات</span><strong>'+s.issues+'</strong></article><article><span>أرقام غير صالحة</span><strong>'+s.invalidNumbers+'</strong></article><article><span>التكرارات المحتملة</span><strong>'+s.duplicates+'</strong></article><article><span>الإجماليات المستبعدة</span><strong>'+s.aggregates+'</strong></article><article><span>الشيتات الفارغة</span><strong>'+s.emptySheets+'</strong></article></div><p>الفترة المكتشفة: '+esc(period)+'. النطاق مأخوذ من تواريخ الملف، ولا توجد سنوات ثابتة.</p><div class="table-wrap"><table><thead><tr><th>الشيت</th><th>التصنيف</th><th>صفوف البيانات</th><th>بنود مستخرجة</th><th>مشكلات</th><th>الفترة</th></tr></thead><tbody>'+rows+'</tbody></table></div>'+issueDetails+'<p class="hint">الصفوف غير المفهومة والمكررة لا تدخل الاعتماد تلقائيًا. يمكنك فتح تفاصيل أي شيت عند الحاجة فقط.</p>';
 const go=element('button','موافق، اعتمد الملف كله واستورد البيانات المفهومة');go.type='button';go.disabled=!scan.sheets.some(x=>x.ready&&x.analysis?.records?.length);go.addEventListener('click',()=>approveWholeWorkbookFromScan().catch(e=>note(e.message||'فشل اعتماد الملف.',true)));report.append(go);
 $('ownerFinancialValidation').replaceChildren(report);
 return scan;
}
async function approveWholeWorkbookFromScan(){await importEntireWorkbook();if(pendingWorkbookApproval?.periods?.length)await approveEntireWorkbook();else if(pendingWorkbookApproval){pendingWorkbookApproval=null;await advanceQueuedImport();}}
async function importEntireWorkbook(){
 if(!pendingWorkbookScan||!file)throw new Error('افحص الملف بالكامل أولًا.');
 const scan=pendingWorkbookScan,branchId=$('ownerFinancialBranch')?.value||'';let importedSheets=0,importedRows=0;const batchIds=[];
 for(const sheet of scan.sheets){
  if(!sheet.ready||!sheet.analysis?.records?.length)continue;
  activeSheet=sheet.name;preparedRows=sheet.analysis.records;analysis=sheet.analysis;
  try{const result=await importPrepared(sheet.mapping,sheet.headers,[],branchId,{advance:false,refresh:false});importedSheets++;importedRows+=Number(result.inserted||0);batchIds.push(result.batchId);}
  catch(e){if(!/سبق استيرادهما|لا توجد صفوف صالحة بعد استبعاد/.test(e.message||''))throw e;}
 }
 if(!importedSheets)throw new Error('لم تُضف صفوف جديدة؛ قد يكون الملف مستوردًا بالفعل أو أن صفوفه غير مكتملة.');
 const periods=[...new Set(scan.records.filter(x=>x.period_granularity!=='year').map(x=>x.period_date).filter(Boolean).map(x=>x.slice(0,7)))].sort();const annualYears=[...new Set(scan.records.filter(x=>x.period_granularity==='year').map(x=>String(x.period_date||'').slice(0,4)).filter(Boolean))].sort();
 pendingWorkbookApproval={fileName:scan.fileName,periods,annualYears,recordCount:importedRows,batchIds};
 queuedSheetProcessed=new Set(workbook.SheetNames);queueProgress();
 await refreshOwnerFinancialArchive();if(window.__refreshOwnerDashboard)await window.__refreshOwnerDashboard();
 const panel=element('div');panel.className='validationPanel';
 panel.innerHTML='<h3>اكتمل استيراد الملف</h3><p>تم استيراد '+importedRows+' صف عبر '+importedSheets+' شيت. الفترات: '+(periods[0]||'—')+' إلى '+(periods.at(-1)||'—')+'. البيانات معلقة ولن تدخل الداشبورد قبل الاعتماد.</p>';
 if(!periods.length)panel.append(element('p','لا توجد فترات مالية مؤرخة؛ قوائم الأسعار المستخرجة حُفظت مباشرة كمراجع غير شهرية.'));$('ownerFinancialValidation').append(panel);
 note('تم استيراد الشيتات المفهومة. راجع ملخص الفحص ثم اعتمد الملف كله.');
}
async function approveEntireWorkbook(){
 if(!pendingWorkbookApproval)throw new Error('لا يوجد ملف جاهز للاعتماد.');
 const p=pendingWorkbookApproval,choices=Object.fromEntries(metricChoices.map(([key])=>[key,'excel']));let approved=0,totalRows=0;
 for(const month of p.periods){
  const end=new Date(month+'-01T00:00:00Z');end.setUTCMonth(end.getUTCMonth()+1);end.setUTCDate(0);
  const rows=await listOwnerFinancialRows({tenantId,from:month+'-01',to:end.toISOString().slice(0,10),includePending:true});
  const pending=rows.filter(x=>x.pending_approval);if(!pending.length)continue;if(pending.some(x=>!p.batchIds.includes(x.batch_id)))throw new Error('توجد بيانات معلقة من ملف آخر في '+month+'؛ افصل اعتماد الملفات حتى لا نعتمد بيانات لم تراجعها ضمن هذا الملف.');
  const report=buildGenericHistoricalReport(pending,{from:month+'-01',to:end.toISOString().slice(0,10)});
  await activateOwnerFinancialPeriod({tenantId,month,branchId:null,replacePeriod:false});
  await saveOwnerMonthApproval({tenantId,month,branchId:null,sourceChoices:choices,reconciliation:{scope:'whole-workbook',fileName:p.fileName,period:month,approvedRows:pending.length,totals:report.totals},notes:'اعتماد ملف كامل: '+p.fileName});
  approved++;totalRows+=pending.length;
 }
 for(const year of p.annualYears||[]){
  const rows=await listOwnerFinancialRows({tenantId,from:year+'-01-01',to:year+'-12-31',includePending:true});
  const pending=rows.filter(x=>x.pending_approval&&x.original_row?.__taiba_period_granularity==='year');if(!pending.length)continue;
  const januaryPending=rows.filter(x=>x.pending_approval&&String(x.period_date||'').slice(0,7)===year+'-01');
  if(januaryPending.some(x=>!p.batchIds.includes(x.batch_id)))throw new Error('توجد بيانات معلقة من ملف آخر في يناير '+year+'؛ افصل اعتماد الملفات أولًا.');
  await activateOwnerFinancialPeriod({tenantId,month:year+'-01',branchId:null,replacePeriod:false});approved++;totalRows+=pending.length;
 }
 pendingWorkbookApproval=null;await refreshOwnerFinancialArchive();if(window.__refreshOwnerDashboard)await window.__refreshOwnerDashboard();
 note('تم اعتماد الملف بالكامل: '+approved+' فترات/سنوات و'+totalRows+' صف. بياناته متاحة للداشبورد.');await advanceQueuedImport();
}
function renderMapping(){
 const sheet=workbook?.Sheets[activeSheet];if(!sheet)return;
 const root=$('ownerFinancialMapping');root.replaceChildren();
 const scanButton=element('button','فحص الملف بالكامل');scanButton.type='button';scanButton.className='btn secondary';scanButton.addEventListener('click',()=>{try{scanEntireWorkbook();}catch(e){note(e.message,true);}});root.append(scanButton);
 const skip=element('button','تخطي هذه الورقة والانتقال للتالية');skip.type='button';skip.className='btn secondary';skip.addEventListener('click',()=>advanceQueuedImport().catch(e=>note(e.message,true)));root.append(skip);
 const matrix=XLSX.utils.sheet_to_json(sheet,{header:1,defval:'',raw:false});const header=detectFinancialHeader(matrix);if(!header){note('الورقة فارغة. تخطّها للانتقال إلى الورقة التالية.',true);return;}
 const headers=header.row.map(v=>String(v??''));const rows=matrix.slice(header.index+1);
 const mapping=manualSheetMappings[activeSheet]||suggestFinancialMapping(headers);
 const classification=classifyFinancialSheet({headers,mapping,rows});const summary=element('p','الورقة: '+activeSheet+' · صف العناوين: '+(header.index+1)+' · صفوف البيانات: '+rows.length+' · التصنيف المقترح: '+classification.label+' · الثقة '+Math.round(classification.confidence*100)+'%');root.append(summary);
 const table=element('table'),thead=element('thead'),hr=element('tr');['عمود الملف','الحقل في النظام'].forEach(v=>hr.append(element('th',v)));thead.append(hr);table.append(thead);
 const body=element('tbody');
 headers.forEach((name,index)=>{const tr=element('tr'),td1=element('td',name||'عمود بلا اسم'),td2=element('td'),select=element('select');select.append(new Option('— تجاهل العمود —',''));FINANCIAL_FIELDS.forEach(field=>select.append(new Option(field.label,field.key)));select.value=mapping.find(x=>x.columnIndex===index)?.fieldKey||'';select.addEventListener('change',()=>{mapping[index]={columnIndex:index,header:name,fieldKey:select.value,confidence:'manual'};root.dataset.mapping=JSON.stringify(mapping);manualSheetMappings[activeSheet]=mapping.map(item=>({...item}));});td2.append(select);tr.append(td1,td2);body.append(tr);});table.append(body);root.append(table);
 const branch=element('label','ربط الفرع (اختياري) '),branchSelect=element('select');branchSelect.id='ownerFinancialBranch';branchSelect.append(new Option('غير محدد / ملف مجمع',''));branches.forEach(b=>branchSelect.append(new Option(b.name,b.id)));branch.append(branchSelect);root.append(branch);
 const metric=element('p','اربط التاريخ مباشرة أو اربط السنة والشهر معًا. ويمكن للملف أن يحتوي عمودًا مستقلًا لكل بند مالي أو عمودًا واحدًا لنوع الحركة.');root.append(metric);
 const preview=element('div');preview.className='table-wrap';const sample=element('table'),sh=element('thead'),srow=element('tr');headers.forEach(v=>srow.append(element('th',v)));sh.append(srow);sample.append(sh);const sb=element('tbody');rows.filter(r=>r.some(v=>String(v).trim())).slice(0,5).forEach(r=>{const tr=element('tr');headers.forEach((_,i)=>tr.append(element('td',r[i]??'')));sb.append(tr);});sample.append(sb);preview.append(sample);root.append(preview);
 const inspect=element('button','فحص البيانات قبل الاستيراد');inspect.type='button';inspect.addEventListener('click',()=>{const map=JSON.parse(root.dataset.mapping||JSON.stringify(mapping));analysis=analyzeFinancialRows({headers,rows,mapping:map,rowOffset:header.index+1});preparedRows=analysis.records;const report=element('div');report.className='validationPanel';report.append(element('h3','نتيجة الفحص'));report.append(element('p','صفوف الملف: '+rows.filter(row=>row.some(value=>String(value).trim())).length+' · بنود مستخرجة: '+analysis.records.length+' · أخطاء: '+analysis.issueCount+' · تكرارات محتملة: '+analysis.duplicateRows+' · إجماليات مستبعدة: '+analysis.aggregateRows+' · أرقام غير صالحة: '+analysis.invalidNumbers+' · حقول مطلوبة ناقصة: '+analysis.missingRequired));if(analysis.issues.length){const ul=element('ul');analysis.issues.slice(0,30).forEach(x=>ul.append(element('li','صف '+x.row+': '+x.message)));report.append(ul);}const go=element('button','استيراد الصفوف الصالحة إلى السحابة');go.type='button';go.disabled=!analysis.ready||!analysis.records.length;go.addEventListener('click',()=>importPrepared(map,headers,rows,branchSelect.value).catch(e=>note(e.message,true)));report.append(go);const out=$('ownerFinancialValidation');out.replaceChildren(report);});root.append(inspect);
}
async function digest(buffer){const bytes=await crypto.subtle.digest('SHA-256',buffer);return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');}
async function importPrepared(mapping,headers,rawRows,branchId,{advance=true,refresh=true}={}){
 const existing=await listOwnerFinancialRows({tenantId,includePending:true});
 const keyOf=x=>[x.period_date,String(x.metric_key||'').trim().toLocaleLowerCase('ar'),String(x.item_name||'').trim().toLocaleLowerCase('ar'),String(x.category_name||'').trim().toLocaleLowerCase('ar'),String(x.currency_code||'').trim().toUpperCase(),x.branch_id||''].join('|');
 const existingByKey=new Map(existing.map(x=>[keyOf(x),x])),skipped=[],rows=[];
 for(const x of preparedRows){
  const matchedBranch=x.branch_name?branches.find(b=>String(b.name).trim().toLocaleLowerCase('ar')===String(x.branch_name).trim().toLocaleLowerCase('ar')):null;
  const resolvedBranch=x.branch_name?(matchedBranch?.id||null):(branchId||null);
  if(!isFinancialImportRowImportable(x)){skipped.push({row:x._rowNumber,reason:'صف غير مكتمل أو مكرر داخل الملف'});continue;}
  if(x.branch_name&&!matchedBranch){skipped.push({row:x._rowNumber,reason:'اسم الفرع غير مطابق لفروع المعمل'});continue;}
  const candidate={...x,branch_id:resolvedBranch},existingMatch=existingByKey.get(keyOf(candidate));
  const sameValues=existingMatch&&Number(existingMatch.amount||0)===Number(x.amount||0)&&Number(existingMatch.quantity||0)===Number(x.quantity||0)&&Number(existingMatch.unit_cost||0)===Number(x.unit_cost||0)&&Number(existingMatch.selling_price||0)===Number(x.selling_price||0)&&Number(existingMatch.weight||0)===Number(x.weight||0)&&String(existingMatch.currency_code||'').toUpperCase()===String(x.currency_code||'').toUpperCase();
  if(existingMatch&&sameValues){skipped.push({row:x._rowNumber,reason:'هذا الصف بالقيم نفسها مستورد بالفعل'});continue;}
  if(existingMatch&&existingMatch.pending_approval){skipped.push({row:x._rowNumber,reason:'يوجد إصدار أحدث غير معتمد لنفس البند؛ راجعه واعتمده أولًا'});continue;}
  rows.push({branch_id:resolvedBranch,sheet_name:activeSheet,row_number:x._rowNumber,period_date:x.period_date,metric_key:String(x.metric_key).trim(),amount:x.amount,quantity:x.quantity,item_name:x.item_name,category_name:x.category_name,unit_cost:x.unit_cost,selling_price:x.selling_price,weight:x.weight,currency_code:x.currency_code,original_row:{...Object.fromEntries(headers.map((h,i)=>[String(h||'عمود '+(i+1)),x._original[i]??''])),__taiba_period_granularity:x.period_granularity||'month'},row_fingerprint:x._fingerprint});existingByKey.set(keyOf({...x,branch_id:resolvedBranch}),{...x,branch_id:resolvedBranch,pending_approval:true});
 }
 if(!rows.length)throw new Error('لا توجد صفوف صالحة بعد استبعاد التكرارات والتعارضات.');
 const dates=rows.map(x=>x.period_date).filter(Boolean).sort();const fileHash=await digest(await file.arrayBuffer());const batch=await createOwnerFinancialBatch({tenantId,fileName:file.name,fileSha256:fileHash+':'+activeSheet,sourceFileSha256:fileHash,file,sourceLabel:'مسار المحاسب المستقل',periodStart:dates[0]||null,periodEnd:dates.at(-1)||null,mappingSnapshot:{sheet:activeSheet,headers,mapping},sheetSummary:[{name:activeSheet,rows:rows.length,classification:classifyFinancialSheet({headers,mapping,rows}).type}],rows,rowsTotal:preparedRows.length,rowsSkipped:skipped.length});
 invalidateApproval();note('تم استيراد '+rows.length+' صف إلى مراجعة واعتماد الفترة. تم استبعاد '+skipped.length+' صفًا بسبب نقص أو تكرار أو تعارض أو فرع غير مطابق.');if(refresh){await refreshOwnerFinancialArchive();if(window.__refreshOwnerDashboard)await window.__refreshOwnerDashboard();}if(advance)await advanceQueuedImport();return {inserted:rows.length,batchId:batch.id};
}
function renderGenericHistoricalCards(report){
 const source=$('ownerFinancialAnalysisResults');if(!source)return;
 const items=report.items||[],median=values=>{const a=[...values].sort((x,y)=>x-y);if(!a.length)return 0;const i=Math.floor(a.length/2);return a.length%2?a[i]:(a[i-1]+a[i])/2;};
 const medianCount=median(items.map(x=>x.count)),medianProfit=median(items.map(x=>x.unitProfit));
 const portfolio=items.map(x=>({...x,segment:x.count>=medianCount&&x.unitProfit>=medianProfit?'star':x.count>=medianCount?'cash-cow':x.unitProfit>=medianProfit?'question':'dog'}));
 const rows=arr=>arr.map(x=>'<tr><td>'+esc(x.name)+'</td><td>'+x.count+'</td><td>'+money(x.revenue)+'</td><td>'+money(x.cost)+'</td><td>'+money(x.unitProfit)+'</td><td>'+money(x.profit)+'</td></tr>').join('')||'<tr><td colspan="6">لا توجد بيانات كافية لهذا التقرير.</td></tr>';
 const annualMap=new Map((report.annual||[]).map(item=>[item.year,{year:item.year,revenue:item.revenue||0,expenses:item.expenses||0,cases:item.cases||0}]));if(!annualMap.size)for(const m of report.monthly){const y=m.month.slice(0,4),v=annualMap.get(y)||{year:y,revenue:0,expenses:0,cases:0};v.revenue+=m.revenue;v.expenses+=m.expenses;v.cases+=m.cases;annualMap.set(y,v);}
 const annual=[...annualMap.values()].sort((a,b)=>a.year.localeCompare(b.year)),seasonRows=report.seasonality.map(m=>'<tr><td>'+m.month+'</td><td>'+money(m.revenue)+'</td><td>'+Math.round(m.cases)+'</td><td>'+m.years+'</td></tr>').join(''),plan=report.monthlyPlan;
 const barChart=(title,data,format=value=>Number(value).toLocaleString('ar-EG'))=>{const max=Math.max(1,...data.map(x=>Math.abs(Number(x.value)||0)));const bars=data.map(x=>'<div class="owner-source-chart-row"><span>'+esc(x.label)+'</span><div class="owner-source-chart-track"><i class="'+(Number(x.value)<0?'negative':'')+'" style="width:'+Math.max(1,Math.round(Math.abs(Number(x.value)||0)/max*100))+'%"></i></div><strong>'+esc(format(x.value))+'</strong></div>').join('');return '<section class="owner-source-chart"><h4>'+esc(title)+'</h4><div class="owner-source-chart-list">'+(bars||'<p class="muted">لا توجد بيانات كافية للرسم.</p>')+'</div></section>';};
 const annualChart=barChart('الإيراد والمصروفات حسب السنة',annual.flatMap(x=>[{label:x.year+' · الإيراد',value:x.revenue},{label:x.year+' · المصروفات',value:x.expenses}]),money),groups=[['النجوم','star'],['أبقار حلوب','cash-cow'],['علامات الاستفهام','question'],['كلاب','dog']],bcgChart=barChart('توزيع فئات BCG',groups.map(([label,key])=>({label,value:portfolio.filter(x=>x.segment===key).length}))),seasonChart=barChart('موسمية الحالات حسب الشهر',report.seasonality.map(x=>({label:x.month,value:x.cases}))),demandItems=[...items].sort((a,b)=>b.count-a.count).slice(0,8),demandChart=barChart('الأكثر طلبًا · عدد الطلبات',demandItems.map(x=>({label:x.name,value:x.count}))),profitItems=[...items].sort((a,b)=>b.profit-a.profit).slice(0,8),profitChart=barChart('الأعلى ربحًا حسب بيانات المحاسب',profitItems.map(x=>({label:x.name,value:x.profit})),money);
 const annualRows=annual.map(x=>'<tr><td>'+x.year+'</td><td>'+money(x.revenue)+'</td><td>'+money(x.expenses)+'</td><td>'+money(x.revenue-x.expenses)+'</td><td>'+Math.round(x.cases)+'</td></tr>').join(''),trendRows=annual.map(x=>'<tr><td>'+x.year+'</td><td>'+money(x.revenue)+'</td><td>'+money(x.expenses)+'</td><td>'+money(x.revenue-x.expenses)+'</td><td>'+(x.revenue?((x.revenue-x.expenses)/x.revenue*100).toFixed(1)+'%':'—')+'</td></tr>').join(''),outlookRows=plan?(plan.outlook||[]).map(x=>'<tr><td>'+x.month+'</td><td>'+money(x.revenue)+'</td><td>'+Math.round(x.cases)+'</td><td>'+x.years+'</td></tr>').join(''):'';
 source.innerHTML=[
 '<div class="history-analysis-head"><h3>تحليل المسار المالي للمحاسب</h3><p>بيانات مستقلة مستوردة من ملف المحاسب، منفصلة عن التشغيل الحي ولا تُنشئ فواتير أو زيارات.</p></div>','<h4>الرسم السنوي</h4>'+annualChart,
 '<h4>الملخص السنوي</h4><div class="table-wrap"><table><thead><tr><th>السنة</th><th>الإيراد</th><th>المصروفات</th><th>الصافي المبدئي</th><th>الحالات</th></tr></thead><tbody>'+annualRows+'</tbody></table></div>',
 '<h4>اتجاه الأداء المالي السنوي</h4><div class="table-wrap"><table><thead><tr><th>السنة</th><th>الإيراد</th><th>المصروفات</th><th>الصافي</th><th>الهامش</th></tr></thead><tbody>'+trendRows+'</tbody></table></div>',
 '<h4>مصفوفة BCG</h4><div class="history-analysis-kpis">'+groups.map(([label,key])=>'<article><span>'+label+'</span><strong>'+portfolio.filter(x=>x.segment===key).length+'</strong></article>').join('')+'</div>'+bcgChart,
 '<h4>تفاصيل فئات BCG</h4><div class="table-wrap"><table><thead><tr><th>التحليل</th><th>العدد</th><th>الإيراد</th><th>التكلفة</th><th>ربح الوحدة</th><th>إجمالي الربح</th></tr></thead><tbody>'+rows(portfolio)+'</tbody></table></div>',
 '<h4>خطة الشهر التالي</h4><p>'+(plan?'الشهر '+plan.month+' · هدف الإيراد '+money(plan.revenue)+' · هدف الحالات '+Math.round(plan.cases)+' · متوسط '+plan.years+' سنة/سنوات متاحة في بيانات المحاسب لنفس الشهر. هذه أهداف استرشادية وليست ضمانًا.':'لا توجد بيانات كافية لبناء الخطة.')+'</p>',
 '<h4>خطة الأشهر الثلاثة التالية</h4><div class="table-wrap"><table><thead><tr><th>الشهر</th><th>هدف الإيراد</th><th>هدف الحالات</th><th>عدد السنوات المستخدمة</th></tr></thead><tbody>'+outlookRows+'</tbody></table></div>',
 '<h4>موسمية الحالات حسب الشهر</h4>'+seasonChart+'<div class="table-wrap"><table><thead><tr><th>الشهر</th><th>متوسط الإيراد</th><th>متوسط الحالات</th><th>سنوات متاحة</th></tr></thead><tbody>'+seasonRows+'</tbody></table></div>',
 '<h4>الأكثر طلبًا</h4>'+demandChart+'<div class="table-wrap"><table><thead><tr><th>التحليل</th><th>العدد</th><th>الإيراد</th><th>التكلفة</th><th>ربح الوحدة</th><th>الربح</th></tr></thead><tbody>'+rows([...items].sort((a,b)=>b.count-a.count).slice(0,20))+'</tbody></table></div>',
 '<h4>الأكثر ربحية</h4>'+profitChart+'<div class="table-wrap"><table><thead><tr><th>التحليل</th><th>العدد</th><th>الإيراد</th><th>التكلفة</th><th>ربح الوحدة</th><th>الربح</th></tr></thead><tbody>'+rows([...items].sort((a,b)=>b.profit-a.profit).slice(0,20))+'</tbody></table></div>',
 '<h4>الأقل ربحية</h4><div class="table-wrap"><table><thead><tr><th>التحليل</th><th>العدد</th><th>الإيراد</th><th>التكلفة</th><th>ربح الوحدة</th><th>الربح</th></tr></thead><tbody>'+rows([...items].filter(x=>x.unitProfit>=0).sort((a,b)=>a.unitProfit-b.unitProfit).slice(0,20))+'</tbody></table></div>',
 '<h4>تحاليل تحتاج تنشيطًا</h4><div class="table-wrap"><table><thead><tr><th>التحليل</th><th>العدد</th><th>الإيراد</th><th>التكلفة</th><th>ربح الوحدة</th><th>الربح</th></tr></thead><tbody>'+rows(items.filter(x=>x.count<5).sort((a,b)=>a.count-b.count).slice(0,50))+'</tbody></table></div>',
 '<h4>التحاليل الخاسرة</h4><div class="table-wrap"><table><thead><tr><th>التحليل</th><th>العدد</th><th>الإيراد</th><th>التكلفة</th><th>خسارة الوحدة</th><th>النتيجة</th></tr></thead><tbody>'+rows(items.filter(x=>x.unitProfit<0).sort((a,b)=>a.unitProfit-b.unitProfit))+'</tbody></table></div>'
 ].join('');
}
async function refreshArchive(branchId=null){
 const batches=await listOwnerFinancialBatches(tenantId),root=$('ownerFinancialBatches');root.replaceChildren();if(!batches.length)root.append(element('p','لم يتم استيراد ملفات مالية بعد.'));
 for(const b of batches){const card=element('article');card.className='history-file-card';const sheets=(b.sheet_summary||[]).map(item=>item.name+' · '+(item.classification||'غير مصنف')).join('، ');card.append(element('strong',b.file_name),element('p','المستورد: '+b.rows_imported+' · المستبعد: '+(b.rows_skipped||0)+' · '+(b.period_start||'—')+' إلى '+(b.period_end||'—')+' · '+(sheets||'ملخص الورقة غير متاح')+' · '+new Date(b.created_at).toLocaleString('ar-EG')));root.append(card);}
 const rows=await listOwnerFinancialRows({tenantId,includePending:true});const approvals=await listOwnerMonthApprovals({tenantId});const isApproved=row=>{if(!row.period_date)return approvals.some(a=>!branchId||a.branch_id===null||a.branch_id===branchId);const month=String(row.period_date).slice(0,7);return approvals.some(a=>String(a.period_month||'').slice(0,7)===month&&(a.branch_id===null||a.branch_id===row.branch_id));};const activeRows=rows.filter(row=>row.is_active);const approvedRows=activeRows.filter(row=>row.original_row?.__taiba_period_granularity==='year'||isApproved(row));const allPeriods=[...new Set(rows.map(r=>String(r.period_date||'').slice(0,7)).filter(Boolean))];const pendingPeriods=[...new Set(rows.filter(r=>r.pending_approval).map(r=>String(r.period_date||'').slice(0,7)).filter(Boolean))];const report=buildGenericHistoricalReport(approvedRows,{branchId});const t=report.totals;renderGenericHistoricalCards(report);
 $('ownerFinancialSummary').innerHTML='<div class="history-analysis-kpis"><article><span>إيرادات الأشهر المعتمدة</span><strong>'+money(t.revenue)+'</strong></article><article><span>مصروفات الأشهر المعتمدة</span><strong>'+money(t.expenses)+'</strong></article><article><span>الصافي المعتمد</span><strong>'+money(t.profit)+'</strong></article><article><span>الحالات</span><strong>'+Number(t.cases||0).toLocaleString('ar-EG')+'</strong></article></div><p>الفترات الداخلة في التحليل: '+report.periods.join('، ')+'</p><p class="hint">أشهر مستوردة تنتظر اعتماد الدكتور: '+(pendingPeriods.join('، ')||'لا توجد')+'. لا تدخل بيانات الشهر في التحليل النهائي قبل الاعتماد.</p>';
 const tbody=$('ownerFinancialMonthly');tbody.replaceChildren();report.monthly.forEach(m=>{const tr=element('tr');[m.month,m.revenue,m.expenses,m.profit,m.cases].forEach((v,i)=>tr.append(element('td',i?money(v):v)));tbody.append(tr);});
 const seasonal=$('ownerFinancialSeasonality');if(seasonal){seasonal.replaceChildren();report.seasonality.forEach(m=>{const tr=element('tr');[m.month,m.revenue,m.cases,m.years].forEach(v=>tr.append(element('td',v)));seasonal.append(tr);});}
 const items=$('ownerFinancialItems');if(items){items.replaceChildren();report.items.slice(0,30).forEach(item=>{const tr=element('tr');[item.name,item.count,item.revenue,item.cost,item.profit,item.unitProfit].forEach((v,i)=>tr.append(element('td',i<2?v:money(v))));items.append(tr);});}
 const plan=$('ownerFinancialPlan');if(plan)plan.textContent=report.monthlyPlan?'خطة '+report.monthlyPlan.month+' · إيراد مستهدف '+money(report.monthlyPlan.revenue)+' · حالات مستهدفة '+Math.round(report.monthlyPlan.cases)+' · مبنية على '+report.monthlyPlan.years+' سنة/سنوات تاريخية لنفس الشهر.':'لا توجد بيانات شهرية كافية لبناء خطة موسمية بعد.';
}
export async function refreshOwnerFinancialArchive(){if(tenantId){const selected=document.getElementById('branchSelect')?.value;await refreshArchive(selected&&selected!=='all'?selected:null);}}
async function loadSources(){sources=await getOwnerDashboardSources(tenantId);const root=$('ownerFinancialSources');root.replaceChildren();for(const [key,label] of metricChoices){const line=element('label',label+' '),select=element('select');select.append(new Option('بيانات التشغيل الحية','live'),new Option('ملفات المحاسب','excel'));select.value=sources[key]||'live';select.addEventListener('change',async()=>{sources[key]=select.value;invalidateApproval();await saveOwnerDashboardSources(tenantId,sources);note('تم حفظ مصدر '+label+'.');if(window.__refreshOwnerDashboard)await window.__refreshOwnerDashboard();});line.append(select);root.append(line);}}

async function prepareYearApproval(){
 const year=String($('ownerFinancialApprovalYear')?.value||'').trim();
 if(!/^\d{4}$/.test(year))throw new Error('أدخل سنة صحيحة للمراجعة.');
 const branchValue=$('branchSelect')?.value||'all',branchId=branchValue==='all'?null:branchValue;
 const rows=await listOwnerFinancialRows({tenantId,from:year+'-01-01',to:year+'-12-31',includePending:true});
 const scoped=preferPendingFinancialRows(rows.filter(row=>!branchId||row.branch_id===branchId||(row.branch_id==null&&row.metric_key==='test_price')));
 if(!scoped.length)throw new Error('لا توجد بيانات مستوردة لهذه السنة والنطاق.');
 const report=buildGenericHistoricalReport(scoped,{from:year+'-01-01',to:year+'-12-31',branchId});
 const months=report.monthly.map(item=>item.month);
 if(!months.length)throw new Error('لم يتم العثور على أشهر مالية قابلة للاعتماد في السنة المحددة.');
 pendingYearApproval={tenantId,year,branchId,months,rows:scoped,sourceChoices:Object.fromEntries(metricChoices.map(([key])=>[key,sources[key]==='live'?'live':'excel'])),report};
 const target=$('ownerFinancialYearReview');
 const sourceControls=metricChoices.filter(([key])=>key!=='other').map(([key,label])=>'<label>'+esc(label)+' <select data-year-source="'+key+'"><option value="excel" '+(pendingYearApproval.sourceChoices[key]==='excel'?'selected':'')+'>الأرشيف التاريخي</option><option value="live" '+(pendingYearApproval.sourceChoices[key]==='live'?'selected':'')+'>التشغيل الحالي</option></select></label>').join('');
 target.innerHTML='<h4>مراجعة سنة '+esc(year)+'</h4><div class="history-analysis-kpis"><article><span>الإيرادات</span><strong>'+money(report.totals.revenue)+'</strong></article><article><span>المصروفات</span><strong>'+money(report.totals.expenses)+'</strong></article><article><span>صافي الربح</span><strong>'+money(report.totals.profit)+'</strong></article><article><span>الحالات</span><strong>'+Number(report.totals.cases||0).toLocaleString('ar-EG')+'</strong></article></div><p>عدد الصفوف: '+scoped.length+' · الأشهر ذات البيانات: '+months.length+' · الفرع: '+esc(branchId?($('branchSelect').selectedOptions[0]?.textContent||'الفرع المحدد'):'كل الفروع')+'</p><div class="table-wrap"><table><thead><tr><th>الشهر</th><th>الإيرادات</th><th>المصروفات</th><th>الصافي</th><th>الحالات</th></tr></thead><tbody>'+report.monthly.map(item=>'<tr><td>'+esc(item.month)+'</td><td>'+money(item.revenue)+'</td><td>'+money(item.expenses)+'</td><td>'+money(item.profit)+'</td><td>'+Math.round(item.cases)+'</td></tr>').join('')+'</tbody></table></div><h4>مصدر كل مؤشر بعد الاعتماد</h4><div class="year-source-choices">'+sourceControls+'</div><p class="hint">اختَر مصدر كل مؤشر. الافتراضي للأرشيف التاريخي هو ملف المحاسب، ويمكن إبقاء أي مؤشر على التشغيل الحالي. سيُحفظ اعتماد مستقل لكل شهر يحتوي على بيانات داخل السنة.</p>';
 $('ownerFinancialYearApprove').disabled=false;
}
async function approveYear(){
 if(!pendingYearApproval)throw new Error('اعرض مراجعة السنة أولًا.');
 const p=pendingYearApproval,notes=$('ownerFinancialYearNotes')?.value||'';document.querySelectorAll('[data-year-source]').forEach(select=>{p.sourceChoices[select.dataset.yearSource]=select.value;});
 let saved=0;
 for(const month of p.months){
  const monthRows=p.rows.filter(row=>String(row.period_date||'').slice(0,7)===month);
  const nextMonth=new Date(month+'-01T00:00:00Z');nextMonth.setUTCMonth(nextMonth.getUTCMonth()+1);nextMonth.setUTCDate(0);
  const report=buildGenericHistoricalReport(monthRows,{from:month+'-01',to:nextMonth.toISOString().slice(0,10),branchId:p.branchId});
  await activateOwnerFinancialPeriod({tenantId:p.tenantId,month,branchId:p.branchId,replacePeriod:Boolean($('ownerFinancialYearReplaceAll')?.checked)});
  await saveOwnerMonthApproval({tenantId:p.tenantId,month,branchId:p.branchId,sourceChoices:p.sourceChoices,reconciliation:{scope:'year-approval',year:p.year,approvedYearRows:p.rows.length,monthRows:monthRows.length,totals:report.totals,yearTotals:p.report.totals},notes});
  saved++;
 }
 pendingYearApproval=null;$('ownerFinancialYearApprove').disabled=true;
 await refreshOwnerFinancialArchive();
 if(window.__refreshOwnerDashboard)await window.__refreshOwnerDashboard();
 note('تم اعتماد سنة '+p.year+' بنجاح عبر '+saved+' شهرًا وتحديث التحليل والداشبورد.');
}

export async function mountOwnerFinancialImport(currentTenant,tenantBranches=[]){
 if(!currentTenant)return;tenantId=String(currentTenant);branches=tenantBranches;
 let panel=$('ownerFinancialArchive');if(!panel){panel=element('section');panel.id='ownerFinancialArchive';panel.className='panel history-panel';panel.innerHTML='<div class="head"><div><h2>الأرشيف المالي والتاريخي · مسار المحاسب المالي · Excel</h2><p class="muted">ارفع ملفًا بأي اسم وبعدد شيتات متعدد ونطاق زمني مفتوح. افحص الملف كله مرة واحدة، ثم استورد واعتمد بياناته المفهومة.</p></div></div><label>اختيار ملف أو عدة ملفات Excel / CSV / ODS / TSV <input id="ownerFinancialFile" type="file" accept=".xlsx,.xls,.xlsm,.ods,.csv,.tsv" multiple></label><p id="ownerFinancialQueueProgress" class="muted">ارفع ملفًا واحدًا؛ سيتم فحص كل الشيتات معًا تلقائيًا.</p><label>الورقة الحالية <select id="ownerFinancialSheet"></select></label><div id="ownerFinancialMapping"></div><div id="ownerFinancialValidation"></div><h3>ملفات مستوردة</h3><div id="ownerFinancialBatches"></div><h3>ملخص بيانات المحاسب</h3><div id="ownerFinancialSummary"></div><div class="table-wrap"><table><thead><tr><th>الشهر</th><th>الإيراد</th><th>المصروفات</th><th>الصافي</th><th>الحالات</th></tr></thead><tbody id="ownerFinancialMonthly"></tbody></table></div><h3>الموسمية حسب الشهر</h3><div class="table-wrap"><table><thead><tr><th>رقم الشهر</th><th>متوسط الإيراد</th><th>متوسط الحالات</th><th>عدد السنوات</th></tr></thead><tbody id="ownerFinancialSeasonality"></tbody></table></div><h3>خطة الشهر التالي</h3><p id="ownerFinancialPlan">تُحسب بعد استيراد بيانات كافية.</p><h3>تحليل التحاليل والعناصر</h3><div class="table-wrap"><table><thead><tr><th>التحليل / العنصر</th><th>العدد</th><th>الإيراد</th><th>التكلفة</th><th>الربح</th><th>ربح الوحدة</th></tr></thead><tbody id="ownerFinancialItems"></tbody></table></div><h3>رسوم وتحليلات بيانات المحاسب</h3><div id="ownerFinancialAnalysisResults" class="history-analysis-results">جارٍ تجهيز تحليل بيانات المحاسب…</div><section id="ownerFinancialSourcePanel" class="panel"><h3>المصدر الافتراضي للمؤشرات · الاختيار الافتراضي لكل مؤشر</h3><p class="muted">هذه اختيارات مقترحة عند إغلاق الشهر فقط؛ لا تغيّر أرقام لوحة التشغيل أو التحليل المعتمد قبل موافقة الدكتور.</p><div id="ownerFinancialSources"></div></section><section id="ownerFinancialYearApprovalPanel" class="panel"><h3>مراجعة واعتماد سنة كاملة</h3><label>السنة <input id="ownerFinancialApprovalYear" type="number" step="1" placeholder="أي سنة في الملف"></label><label>ملاحظات الاعتماد السنوي <textarea id="ownerFinancialYearNotes"></textarea></label><label><input id="ownerFinancialYearReplaceAll" type="checkbox"> الملف نسخة كاملة للسنة؛ استبدل بيانات الأشهر التي تحتوي على صفوف جديدة بالكامل مع الاحتفاظ بالنسخ القديمة</label><button id="ownerFinancialYearReviewButton" type="button">عرض ملخص السنة للمراجعة</button><button id="ownerFinancialYearApprove" type="button" disabled>اعتماد السنة كاملة</button><div id="ownerFinancialYearReview"></div></section><section id="ownerFinancialApprovalPanel" class="panel"><h3>اعتماد الشهر بعد المطابقة</h3><label>الشهر <input id="ownerFinancialApprovalMonth" type="month"></label><label>ملاحظات <textarea id="ownerFinancialApprovalNotes"></textarea></label><label><input id="ownerFinancialMonthReplaceAll" type="checkbox"> الملف نسخة كاملة لهذا الشهر؛ استبدل بيانات الشهر مع الاحتفاظ بالنسخ القديمة</label><button id="ownerFinancialCompare" type="button">عرض المطابقة والفروق</button><button id="ownerFinancialApprove" type="button" disabled>اعتماد الشهر وحفظ الاختيارات</button><div id="ownerFinancialReconciliation"></div><div id="ownerFinancialNotice" class="notice" role="status"></div><p class="hint">تنبيه: الاستيراد المالي العام يحفظ الصفوف المعيارية وأصل الصف. لا يدمجها مع التشغيل ولا يحولها إلى زيارات أو فواتير، ولا يغيّر بيانات اللايف.</p>';}
 const anchor=document.querySelector('#ownerContent-upload')||document.querySelector('.history-panel')||document.querySelector('#ownerDashboardScreens')||document.querySelector('#workspace');if(anchor&&panel!==anchor&&!panel.isConnected)anchor.append(panel);
 $('ownerFinancialFile').onchange=async e=>{queuedFiles=Array.from(e.target.files||[]);queuedFileIndex=0;queuedSheetProcessed=new Set();if(!queuedFiles.length)return;try{await loadQueuedFile(0);}catch(err){queuedFiles=[];file=null;workbook=null;note(err.message||'تعذر قراءة الملفات.',true);}};
 $('ownerFinancialSheet').onchange=e=>{activeSheet=e.target.value;queueProgress();renderMapping();};
 $('ownerFinancialYearReviewButton').onclick=()=>prepareYearApproval().catch(e=>{pendingYearApproval=null;$('ownerFinancialYearApprove').disabled=true;note(e.message,true);});
 $('ownerFinancialYearApprove').onclick=()=>approveYear().catch(e=>note(e.message,true));
 $('ownerFinancialApprovalYear').addEventListener('change',()=>{pendingYearApproval=null;$('ownerFinancialYearApprove').disabled=true;$('ownerFinancialYearReview').replaceChildren();});
 $('branchSelect')?.addEventListener('change',()=>{pendingYearApproval=null;if($('ownerFinancialYearApprove'))$('ownerFinancialYearApprove').disabled=true;});
 $('ownerFinancialCompare').onclick=async()=>{try{
 const month=$('ownerFinancialApprovalMonth').value;if(!month)throw new Error('اختر شهر المطابقة.');
 const liveReport=window.__ownerLiveReport;const liveAvailable=Boolean(liveReport?.period?.monthStart===month+'-01');
 const branchValue=$('branchSelect')?.value||'all',branchId=branchValue==='all'?null:branchValue;
 const end=new Date(month+'-01T00:00:00Z');end.setUTCMonth(end.getUTCMonth()+1);end.setUTCDate(end.getUTCDate()-1);
 const rows=preferPendingFinancialRows(await listOwnerFinancialRows({tenantId,from:month+'-01',to:end.toISOString().slice(0,10),includePending:true}));
 const excel=buildGenericHistoricalReport(rows,{branchId});if(!rows.length)throw new Error('لا توجد بيانات Excel مستوردة لهذا الشهر.');
 const live=liveAvailable?liveReport.totals||{}:null,pairs=[['الإيرادات','revenue','netBilled','money'],['التحصيل','collections','collected','money'],['المصروفات','expenses','expenses','money'],['الحالات','cases','visits','count'],['الخصومات','discounts','discounts','money'],['التحاليل','tests','tests','count']];
 const comparison=pairs.map(([label,key,field,kind])=>({label,key,field,kind,excel:Number(excel.totals[key]||0),live:live?Number(live[field]||0):null,difference:live?Number(excel.totals[key]||0)-Number(live[field]||0):null}));
 const scopedRows=rows.filter(r=>!branchId||r.branch_id===branchId||(r.branch_id==null&&r.metric_key==='test_price'));const reconciliation={period:month,branchId,scope:branchId?$('branchSelect').selectedOptions[0]?.textContent:'كل الفروع',excelRows:scopedRows.length,comparison,liveReportAvailable:liveAvailable,manualValues:{}};
 pendingApproval={tenantId,month,branchId,sourceChoices:{...sources},reconciliation};
 const comparisonRows=comparison.map(x=>{const defaultSource=live?(sources[x.key]||'live'):'excel';return '<tr><td>'+x.label+'</td><td class="num">'+(x.kind==='money'?money(x.excel):x.excel.toLocaleString('ar-EG'))+'</td><td class="num">'+(live?(x.kind==='money'?money(x.live):x.live.toLocaleString('ar-EG')):'لا يوجد تسجيل حي')+'</td><td class="num">'+(live?(x.kind==='money'?money(x.difference):x.difference.toLocaleString('ar-EG')):'غير متاح')+'</td><td><select data-approval-source="'+x.key+'"><option value="live" '+(defaultSource==='live'?'selected':'')+'>اعتماد النظام</option><option value="excel" '+(defaultSource==='excel'?'selected':'')+'>اعتماد Excel</option><option value="manual">قيمة يدوية</option></select><input type="number" step="0.01" data-approval-manual="'+x.key+'" placeholder="قيمة يدوية" aria-label="قيمة يدوية '+x.label+'"></td></tr>';}).join('');
 $('ownerFinancialReconciliation').innerHTML='<h4>مراجعة '+esc(month)+' · '+esc(reconciliation.scope)+'</h4><p class="hint">'+(live?'مقارنة بين بيانات التشغيل وملف المحاسب.':'لا توجد بيانات تشغيل حية لهذا الشهر؛ يمكنك اعتماد الأرشيف التاريخي بعد مراجعة الصفوف.')+'</p><div class="table-wrap"><table><thead><tr><th>البند</th><th>Excel</th><th>Live</th><th>الفرق (Excel − Live)</th><th>قرار الدكتور / قيمة يدوية</th></tr></thead><tbody>'+comparisonRows+'</tbody></table></div><p>عدد صفوف Excel في الفترة: '+scopedRows.length+'. لم يتم تعديل أي بيانات تشغيلية.</p>';
 $('ownerFinancialApprove').disabled=false;note('راجع الفروق ومصدر كل بند؛ ويمكن إدخال قيمة يدوية قبل اعتماد الشهر.');
 }catch(err){pendingApproval=null;$('ownerFinancialApprove').disabled=true;note(err.message,true);}};
$('ownerFinancialApprove').onclick=async()=>{try{
 if(!pendingApproval)throw new Error('اعرض المطابقة أولًا قبل اعتماد الشهر.');
 if(pendingApproval.reconciliation.liveReportAvailable&&window.__ownerLiveReport?.period?.monthStart!==pendingApproval.month+'-01')throw new Error('تغيرت فترة التشغيل؛ أعد عرض المطابقة.');
 const manualValues={};document.querySelectorAll('[data-approval-source]').forEach(select=>{pendingApproval.sourceChoices[select.dataset.approvalSource]=select.value;});document.querySelectorAll('[data-approval-manual]').forEach(input=>{const value=input.value.trim();if(value!=='')manualValues[input.dataset.approvalManual]=Number(value);});for(const [key,source] of Object.entries(pendingApproval.sourceChoices)){if(source==='manual'&&!Number.isFinite(manualValues[key]))throw new Error('أدخل القيمة اليدوية للبند: '+key);if(source==='manual')pendingApproval.reconciliation.manualValues[key]=manualValues[key];}
 await activateOwnerFinancialPeriod({tenantId:pendingApproval.tenantId,month:pendingApproval.month,branchId:pendingApproval.branchId,replacePeriod:Boolean($('ownerFinancialMonthReplaceAll')?.checked)});
 await saveOwnerMonthApproval({tenantId:pendingApproval.tenantId,month:pendingApproval.month,branchId:pendingApproval.branchId,sourceChoices:pendingApproval.sourceChoices,reconciliation:pendingApproval.reconciliation,notes:$('ownerFinancialApprovalNotes').value});
 pendingApproval=null;$('ownerFinancialApprove').disabled=true;await refreshOwnerFinancialArchive();if(window.__refreshOwnerDashboard)await window.__refreshOwnerDashboard();note('تم حفظ اعتماد الشهر وتحديث التحليل التاريخي ولوحة التشغيل.');
 }catch(err){note(err.message,true);}};
 globalThis.__refreshOwnerFinancialArchive=()=>refreshOwnerFinancialArchive();
 const invalidate=()=>invalidateApproval();$('ownerFinancialApprovalMonth')?.addEventListener('change',invalidate);$('month')?.addEventListener('change',invalidate);$('branchSelect')?.addEventListener('change',invalidate);$('refresh')?.addEventListener('click',invalidate);
 try{await Promise.all([refreshOwnerFinancialArchive(),loadSources()]);}catch(err){note(err.message||'تعذر تحميل الأرشيف المالي.',true);}
}
export async function applyOwnerFinancialSources(tenantId,liveReport,branchId=null){
 if(!tenantId||!liveReport)return liveReport;
 const month=String(liveReport.period?.monthStart||'').slice(0,7);if(!month)return liveReport;
 let approvals;try{approvals=await listOwnerMonthApprovals({tenantId,month});}catch(error){if(error?.code==='42P01'||/does not exist|schema cache/i.test(error?.message||''))return liveReport;throw error;}
 const approval=branchId?(approvals||[]).find(row=>row.branch_id===branchId)||(approvals||[]).find(row=>row.branch_id===null):(approvals||[]).find(row=>row.branch_id===null);
 if(!approval)return {...liveReport,monthApproval:{approved:false,month,branchId,message:'الشهر لم يعتمد بعد؛ تعرض لوحة التشغيل بيانات النظام الحية فقط.'}};
 const choices=approval.source_choices||{},manual=approval.reconciliation_snapshot?.manualValues||{};
 const monthEnd=(()=>{const d=new Date(liveReport.period.monthEnd+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10);})();
 const rows=(await listOwnerFinancialRows({tenantId,from:liveReport.period.monthStart,to:monthEnd})).filter(row=>row.original_row?.__taiba_period_granularity!=='year');
 const historical=buildGenericHistoricalReport(rows,{from:liveReport.period.monthStart,to:monthEnd,branchId});
 const metricMap={revenue:'netBilled',collections:'collected',expenses:'expenses',cases:'visits',discounts:'discounts',tests:'tests'};
 const applyMetric=(target,metric,field,report)=>{if(choices[metric]==='excel'){if(metric==='revenue')target[field]=report.totals.revenue;else if(metric==='collections')target[field]=report.totals.collections;else if(metric==='expenses')target[field]=report.totals.expenses;else if(metric==='cases')target[field]=report.totals.cases;else if(metric==='discounts')target[field]=report.totals.discounts;else target[field]=report.totals.tests;}else if(choices[metric]==='manual'&&Number.isFinite(Number(manual[metric])))target[field]=Number(manual[metric]);};
 const totals={...liveReport.totals};for(const [metric,field] of Object.entries(metricMap))applyMetric(totals,metric,field,historical);
 if(choices.revenue==='excel'||choices.revenue==='manual')totals.grossBilled=Number(totals.netBilled||0)+Number(totals.discounts||0);
 totals.netCash=Number(totals.collected||0)-Number(totals.expenses||0);
 const branchReports=(liveReport.branches||[]).map(branch=>{if(branchId&&branch.id!==branchId)return branch;const scoped=buildGenericHistoricalReport(rows,{from:liveReport.period.monthStart,to:monthEnd,branchId:branch.id}),result={...branch};for(const [metric,field] of Object.entries(metricMap))applyMetric(result,metric,field,scoped);if(choices.revenue==='excel'||choices.revenue==='manual')result.grossBilled=Number(result.netBilled||0)+Number(result.discounts||0);result.netCash=Number(result.collected||0)-Number(result.expenses||0);return result;});
 const next={...liveReport,totals,branches:branchReports,selectedSources:choices,historicalSourceSummary:historical,monthApproval:{approved:true,month,branchId,approvedAt:approval.approved_at,approvalId:approval.id}};
 if(choices.expenses==='excel')next.expenseBreakdown=historical.expenseCategories.map(item=>({branchName:branchId?(liveReport.branches.find(b=>b.id===branchId)?.name||'الفرع المحدد'):'كل الفروع',categoryName:item.name,count:0,amount:item.amount}));
 if(choices.tests==='excel')next.topTests=historical.items.map(item=>({name:item.name,count:item.count,billed:item.revenue})).sort((a,b)=>b.count-a.count);
 return next;
}

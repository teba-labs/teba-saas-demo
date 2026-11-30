import { getSupabaseClient } from '../../core/supabase-client.js';
import { signInWithEmail, getCurrentSession, signOut } from '../../core/auth/session.js';
import { loadMyTenantContext } from '../../core/tenant/context.js';
import { getPreferredTenantId, getPreferredBranchId, rememberWorkspaceSelection } from '../../core/tenant/workspace-selection.js';
import { findPatients, createPatient, getOpenWorkday, createVisitIntake, recordPayment, listBranchOutstandingBalances } from '../../modules/reception/repository.js';
import { listCatalog, listCurrentPrices, listTestParameters, warmCatalogParameters, setCurrentPrice } from '../../modules/catalog/repository.js';
import { listHistoricalResults, confirmHistoricalPatientLink } from '../../modules/migration/historical-results-repository.js';
import { renderHistoricalResultValues } from '../../modules/results/historical-display.js';
import { startBackgroundSync } from '../../offline/background-sync.js';
import { getLabAssetPublicUrl } from '../../modules/settings/assets-repository.js';
import { cacheRows, getCachedRows, replaceCachedRows } from '../../offline/cache.js';
import { listDoctorDirectory, rememberDoctor } from '../../modules/reception/doctor-directory.js';

const $ = id => document.getElementById(id);
const state = { context:null, userId:null, tenant:null, branch:null, staff:[], workday:null, patient:null, catalog:[], doctors:[], prices:new Map(), selected:new Set(), parameters:new Map(), busy:false, stopSync:null, lastVisit:null, visitNumberPromise:null, pendingHistoricalLinkIds:new Set(), historicalSuggestionTimer:null };
const catalogChannel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('taiba-catalog') : null;
window.taibaGetReceptionContext=()=>state.tenant&&state.branch?{
  tenantId:state.tenant.id,branchId:state.branch.id,accountType:state.tenant.accountType,
  staffId:$('staffSelect')?.value||null,branches:(state.tenant.branches||[]).map(b=>({id:b.id,name:b.name}))
}:null;
window.taibaOpenVisitFromHistory=(visitId,branchId)=>{
  if(!visitId)return;
  if(branchId&&state.tenant?.id&&branchId!==state.branch?.id)rememberWorkspaceSelection(state.tenant.id,branchId);
  goToResults(visitId);
};
window.taibaSwitchReceptionBranch=async branchId=>{
  if(!branchId||!state.tenant?.branches?.some(branch=>branch.id===branchId))throw new Error('الفرع المطلوب غير متاح لهذا الحساب.');
  if(state.branch?.id===branchId)return;
  $('branchSelect').value=branchId;
  await loadBranch();
  window.dispatchEvent(new CustomEvent('taiba:reception-context'));
};
const money = n => `${Number(n || 0).toFixed(2)} ج.م`;
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const dateStamp = () => new Date().toISOString().slice(0,10).replaceAll('-','');
async function loadDoctorDirectory(){
  if(!state.tenant||!state.branch)return;
  try{
    state.doctors=await listDoctorDirectory({tenantId:state.tenant.id,branchId:state.branch.id});
    const names=[...new Set(state.doctors.map(row=>row.display_name).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ar'));
    const titles=[...new Set(state.doctors.map(row=>row.title).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ar'));
    $('doctorNameOptions').innerHTML=names.map(value=>'<option value="'+escapeHtml(value)+'"></option>').join('');
    const titleValues=[...new Set([...titles,...['دكتور','دكتورة','أستاذ دكتور','أستاذة دكتورة','استشاري','أخصائي','أخصائية','طبيب','طبيبة']])];
    $('doctorTitleOptions').innerHTML=titleValues.map(value=>'<option value="'+escapeHtml(value)+'"></option>').join('');
  }catch(error){notice('تعذر تحديث قائمة الأطباء المحفوظة: '+(error.message||''),true);}
}
async function refreshReceptionCatalog(){
  if(!state.tenant||!state.branch)return;
  const catalog=await listCatalog({tenantId:state.tenant.id,branchId:state.branch.id});
  const prices=await listCurrentPrices({tenantId:state.tenant.id,branchId:state.branch.id,testIds:catalog.map(test=>test.id)});
  state.catalog=catalog;state.prices=new Map(prices.map(price=>[price.test_id,price]));
  if(navigator.onLine!==false){try{await warmCatalogParameters({tenantId:state.tenant.id,branchId:state.branch.id,testIds:catalog.map(test=>test.id)});}catch{}}
  renderCatalog();
}
catalogChannel?.addEventListener('message',event=>{
  if(event.data?.type==='catalog-updated')refreshReceptionCatalog().catch(error=>notice(error.message||'تعذر تحديث التحاليل بعد تعديل الكتالوج.',true));
});
window.addEventListener('online',()=>loadDoctorDirectory().catch(error=>notice(error.message||'تعذر مزامنة قائمة الأطباء.',true)));
const makeCode = prefix => `${prefix}-${dateStamp()}-${crypto.randomUUID().replaceAll('-','').slice(0,8).toUpperCase()}`;
const paymentMethodLabels = {cash:'نقدي',card:'بطاقة',wallet:'محفظة إلكترونية',bank_transfer:'تحويل بنكي',other:'أخرى'};
function notice(message,error=false){const el=$('notice');el.textContent=message;el.className=`notice show${error?' error':''}`;clearTimeout(notice.timer);notice.timer=setTimeout(()=>el.className='notice',6500);}
function busy(button,on,label){if(!button)return;button.disabled=on;if(on){button.dataset.label=button.textContent;button.textContent=label||'جارٍ التنفيذ…';}else if(button.dataset.label){button.textContent=button.dataset.label;delete button.dataset.label;}}
function currentStaff(){return $('staffSelect').value || null;}
function shortCodePart(value,fallback){
  const map={ا:'A',أ:'A',إ:'A',آ:'A',ء:'A',ب:'B',ت:'T',ث:'TH',ج:'J',ح:'H',خ:'KH',د:'D',ذ:'DH',ر:'R',ز:'Z',س:'S',ش:'SH',ص:'S',ض:'D',ط:'T',ظ:'Z',ع:'A',غ:'GH',ف:'F',ق:'Q',ك:'K',ل:'L',م:'M',ن:'N',ه:'H',ة:'H',و:'W',ي:'Y',ى:'A'};
  let raw=String(value||'').trim().toLowerCase();
  if(raw.startsWith('ال'))raw=raw.slice(2);
  const latin=[...raw].map(ch=>map[ch]||(/[a-z0-9]/i.test(ch)?ch.toUpperCase():'')).join('').replace(/[^A-Z0-9]/g,'');
  return (latin||fallback).slice(0,3).padEnd(2,'X');
}
async function newReferenceCodes(){
  $('patientNumberPreview').value=makeCode('P');
  const safeFallback=makeCode('V');
  $('visitNumber').value=safeFallback;
  $('visitNumber').title='يتم حجز رقم تسلسلي آمن للفرع عند توفر اتصال السحابة وتفعيل ترقيم الزيارات.';
  state.visitNumberPromise=(async()=>{
    if(!state.tenant?.id||!state.branch?.id||navigator.onLine===false)return;
    const tenantCode=shortCodePart(state.tenant.slug||state.tenant.name,'LAB');
    const branchCode=shortCodePart(state.branch.name,'BR');
    try{
      const {data,error}=await getSupabaseClient().rpc('reserve_branch_visit_number',{
        p_tenant_id:state.tenant.id,p_branch_id:state.branch.id,p_tenant_code:tenantCode,p_branch_code:branchCode
      });
      if(error)throw error;
      if(typeof data==='string'&&data.trim()){
        $('visitNumber').value=data;
        $('visitNumber').title='رقم تسلسلي محجوز بأمان لهذا الفرع.';
      }
    }catch(error){
      // Keep the existing collision-resistant reference until migration 076 is applied.
      $('visitNumber').value=safeFallback;
      $('visitNumber').title='الترقيم التسلسلي المختصر يحتاج تفعيل تحديث قاعدة البيانات 076. الرمز الحالي آمن وفريد.';
    }
  })();
  await state.visitNumberPromise;
}
function showPaymentReceipt({patientName,visitNumber,amount,method,staffName,paymentId}){
  const brand=globalThis.__taibaTenantBrand||{}, lab=brand.settings||{}, print=brand.printSettings||{};
  const logoPath=print.showLogo===false?'':(print.logoPath||lab.logo_path||''), logo=logoPath?getLabAssetPublicUrl(logoPath):'';
  const signature=print.showSignature&&print.signaturePath?getLabAssetPublicUrl(print.signaturePath):'';
  const labName=lab.laboratory_name||'Taiba Smart Lab', branch=brand.branch||{};
  const contact=[print.showBranch===false?'':(branch.name?'فرع '+branch.name:''),print.showPhone===false?'':(branch.phone||lab.phone||lab.whatsapp||''),print.showAddress===false?'':(branch.address||lab.address||'')].filter(Boolean).join(' · ');
  const doctor=print.showDoctor===false?'':(lab.doctor_name||''), footer=print.footerText||lab.report_footer||'شكرًا لثقتكم في معامل طيبة';
  $('paymentReceiptContent').innerHTML=`<div style="text-align:center">${logo?'<img src="'+escapeHtml(logo)+'" alt="شعار المعمل" style="max-width:120px;max-height:65px;object-fit:contain">':''}<h2>${escapeHtml(print.title||'إيصال تحصيل')}</h2><strong>${escapeHtml(labName)}</strong>${doctor?'<p>'+escapeHtml(doctor)+'</p>':''}${contact?'<small>'+escapeHtml(contact)+'</small>':''}</div><hr><p>اسم المريض: <b>${escapeHtml(patientName)}</b></p><p>رقم الزيارة: <b>${escapeHtml(visitNumber)}</b></p><p>المبلغ المحصل: <b>${money(amount)}</b></p><p>طريقة الدفع: <b>${escapeHtml(paymentMethodLabels[method]||method)}</b></p><p>الموظف: <b>${escapeHtml(staffName||'—')}</b></p><p>التاريخ والوقت: <b>${new Date().toLocaleString('ar-EG')}</b></p>${paymentId?'<p>مرجع العملية: '+escapeHtml(paymentId)+'</p>':''}${signature?'<div style="text-align:left"><img src="'+escapeHtml(signature)+'" alt="التوقيع" style="max-width:130px;max-height:65px;object-fit:contain"></div>':''}<hr><p style="text-align:center">${escapeHtml(footer)}</p>`;
  const paper=print.paperSize==='A5'?'A5':'A4', orientation=print.orientation==='landscape'?'landscape':'portrait', margin=Math.min(30,Math.max(5,Number(print.margin)||12));
  let style=document.getElementById('tenant-print-page-style');if(!style){style=document.createElement('style');style.id='tenant-print-page-style';document.head.append(style);}
  style.textContent='@page{size:'+paper+' '+orientation+';margin:'+margin+'mm}';$('paymentReceipt').dataset.receiptReady='true';$('paymentReceipt').hidden=false;
}
function setPatient(patient){
  state.patient=patient;$('selectedPatient').hidden=!patient;$('patientHistoricalPanel').hidden=true;
  $('selectedPatient').innerHTML=patient?`<div><strong>${escapeHtml([patient.title,patient.full_name].filter(Boolean).join(' '))}</strong><small>${escapeHtml(patient.phone||'لا يوجد هاتف')} · كود الملف: ${escapeHtml(patient.patient_number||'—')}${patient.age_value!=null?' · العمر: '+escapeHtml(patient.age_value)+' '+({days:'يوم',months:'شهر',years:'سنة'}[patient.age_unit]||''):''}</small></div><div class="selected-actions"><button id="clearPatient" class="button button-ghost" type="button">تغيير المريض</button><button id="showPatientHistory" class="button button-secondary" type="button">النتائج التاريخية</button></div>`:'';
  updateTotals();
  if(patient){$('newPatientDetails').open=false;$('clearPatient').addEventListener('click',()=>setPatient(null));$('showPatientHistory').addEventListener('click',e=>showPatientHistory(e.currentTarget));}
}
async function showPatientHistory(button){
  if(!state.patient||!state.branch)return;busy(button,true,'جارٍ تحميل النتائج…');
  try{
    const [linked,unlinked]=await Promise.all([
      listHistoricalResults({tenantId:state.tenant.id,branchId:state.branch.id,patientId:state.patient.id,limit:200}),
      listHistoricalResults({tenantId:state.tenant.id,branchId:state.branch.id,search:state.patient.full_name,limit:200})
    ]);
    const map=new Map([...linked,...unlinked.filter(row=>!row.patient_id)].map(row=>[row.id,row]));
    const rows=[...map.values()].sort((a,b)=>String(b.result_date).localeCompare(String(a.result_date)));
    const host=$('patientHistoricalList');host.replaceChildren();
    if(!rows.length)host.append(document.createTextNode('لا توجد نتائج تاريخية مرتبطة بهذا المريض أو محفوظة باسمه في هذا الفرع.'));
    for(const row of rows){
      const card=document.createElement('article');card.className='historical-result-card';
      const heading=document.createElement('strong');heading.textContent=row.test_name_snapshot+' · '+row.result_date;card.append(heading);
      const label=document.createElement('small');label.textContent='نتيجة تاريخية · '+row.patient_name_snapshot+(row.patient_age_raw?' · العمر وقتها: '+row.patient_age_raw+' '+(row.patient_age_unit||''):'');card.append(label);
      card.append(renderHistoricalResultValues(row.result_data));
      const source=document.createElement('small');source.textContent='المصدر: '+(row.source_file_name||'سجل تاريخي')+' · '+(row.source_sheet_name||'')+' · صف '+(row.source_row_number||'—');card.append(source);host.append(card);
    }
    $('patientHistoricalPanel').hidden=false;
  }catch(error){notice(error.message||'تعذر تحميل النتائج التاريخية.',true);}finally{busy(button,false);}
}
async function start(){
  const session=await getCurrentSession();
  if(!session){$('loginPanel').hidden=false;$('workspace').hidden=true;$('signOut').hidden=true;return;}
  state.context=await loadMyTenantContext();state.userId=state.context.user.id;
  $('loginPanel').hidden=true;$('workspace').hidden=false;$('signOut').hidden=false;
  $('tenantSelect').innerHTML=state.context.tenants.map(t=>`<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('');
  if(!state.context.tenants.length)throw new Error('الحساب لا يملك معملًا نشطًا.');
  $('tenantSelect').onchange=()=>selectTenant($('tenantSelect').value).catch(e=>notice(e.message,true));
  $('tenantSelect').value=getPreferredTenantId(state.context.tenants)||state.context.tenants[0].id;
  await selectTenant($('tenantSelect').value);
}
async function selectTenant(id){
  state.tenant=state.context.tenants.find(t=>t.id===id);if(!state.tenant)return;
  rememberWorkspaceSelection(state.tenant.id);
  const branches=state.tenant.branches||[];
  $('branchSelect').innerHTML=branches.map(b=>`<option value="${escapeHtml(b.id)}">${escapeHtml(b.name)}</option>`).join('');
  $('branchSelect').onchange=()=>loadBranch().catch(e=>notice(e.message,true));
  if(!branches.length){$('intakePanel').hidden=true;$('workdayStatus').textContent='لا يوجد فرع متاح لهذا الحساب.';return;}
  $('branchSelect').value=getPreferredBranchId(state.tenant.id,branches)||branches[0].id;await loadBranch();
}
async function loadBranch(){
  state.stopSync?.();state.stopSync=null;
  state.branch=state.tenant.branches.find(b=>b.id===$('branchSelect').value);if(!state.branch)return;
  rememberWorkspaceSelection(state.tenant.id,state.branch.id);
  await loadDoctorDirectory();
  state.patient=null;state.selected.clear();state.workday=null;state.staff=[];$('patientMatches').innerHTML='<p class="muted">ابدأ البحث لاختيار مريض مسجل.</p>';setPatient(null);
  $('intakePanel').hidden=true;setReceptionView('intake');$('recentVisits').innerHTML='<p class="muted">جارٍ تحميل الزيارات…</p>';$('balancesList').innerHTML='<p class="muted">جارٍ تحميل المديونيات…</p>';
  state.stopSync=startBackgroundSync({tenantId:state.tenant.id,branchId:state.branch.id});
  const db=getSupabaseClient();let staffRows=[];
  if(navigator.onLine===false)staffRows=(await getCachedRows('staff_directory',{tenantId:state.tenant.id,branchId:state.branch.id})).filter(x=>x.is_active);
  else{
    let query=db.from('staff_directory').select('id,tenant_id,branch_id,display_name,auth_user_id,is_active').eq('tenant_id',state.tenant.id).eq('branch_id',state.branch.id).eq('is_active',true);
    if(state.tenant.accountType==='employee')query=query.eq('auth_user_id',state.userId);
    const result=await query.order('display_name');
    if(result.error){if(/fetch|network|offline/i.test(result.error.message||''))staffRows=(await getCachedRows('staff_directory',{tenantId:state.tenant.id,branchId:state.branch.id})).filter(x=>x.is_active);else throw result.error;}
    else{staffRows=result.data||[];await replaceCachedRows('staff_directory',staffRows,{tenantId:state.tenant.id,branchId:state.branch.id});}
  }
  if(state.tenant.accountType==='employee')staffRows=staffRows.filter(x=>x.auth_user_id===state.userId);
  state.staff=staffRows;$('staffSelect').disabled=state.tenant.accountType==='employee';
  $('staffSelect').innerHTML=state.staff.map(s=>`<option value="${escapeHtml(s.id)}">${escapeHtml(s.display_name)}</option>`).join('');
  window.dispatchEvent(new CustomEvent('taiba:reception-context'));
  const workdayResult=await getOpenWorkday({tenantId:state.tenant.id,branchId:state.branch.id}).catch(error=>({error}));
  state.workday=workdayResult.error?null:workdayResult;
  $('workdayStatus').className='status '+(state.workday?'good':'bad');
  $('workdayStatus').textContent=state.workday?`يوم العمل مفتوح: ${state.workday.work_date}`:`لا يوجد يوم عمل مفتوح. ${workdayResult.error?.message||''}`;
  if(!state.workday){const openLink=document.createElement('a');openLink.href='workday.html';openLink.className='button button-secondary';openLink.textContent='فتح يوم العمل';openLink.style.marginInlineStart='8px';$('workdayStatus').append(document.createTextNode(' '),openLink);}
  $('intakeWorkdayChip').textContent=state.workday?`يوم العمل · ${state.workday.work_date}`:'يوم العمل مغلق';
  $('visitDate').value=state.workday?.work_date||'—';
  if(!state.staff.length)$('workdayStatus').textContent+=' لا توجد هوية موظف نشطة مرتبطة بهذا الحساب في الفرع.';
  if(!state.workday||!state.staff.length){await loadRecent();await loadBalances();setReceptionView('recent');window.dispatchEvent(new CustomEvent('taiba:reception-context'));return;}
  const catalog=await listCatalog({tenantId:state.tenant.id,branchId:state.branch.id});state.catalog=catalog;
  const prices=await listCurrentPrices({tenantId:state.tenant.id,branchId:state.branch.id,testIds:catalog.map(t=>t.id)});
  state.prices=new Map(prices.map(p=>[p.test_id,p]));state.parameters.clear();
  if(navigator.onLine!==false){try{await warmCatalogParameters({tenantId:state.tenant.id,branchId:state.branch.id,testIds:catalog.map(t=>t.id)});}catch(error){notice('تعذر استكمال تجهيز بيانات التحاليل للعمل دون اتصال: '+(error.message||''),true);}}
  $('intakePanel').hidden=false;await newReferenceCodes();renderCatalog();await loadRecent();await loadBalances();setReceptionView('intake');window.dispatchEvent(new CustomEvent('taiba:reception-context'));
}
function renderCatalog(){
  const term=$('catalogSearch').value.trim().toLowerCase(),host=$('catalogList');
  const available=state.catalog.filter(t=>`${t.name} ${t.code} ${t.category||''}`.toLowerCase().includes(term));
  $('catalogCount').textContent=`التحاليل المتاحة: ${available.length}`;
  host.innerHTML=available.length?available.map(t=>{
    const price=state.prices.get(t.id),checked=state.selected.has(t.id);
    const priceSetup=!price?(state.tenant?.accountType==='owner'
      ? `<div class="quick-price"><input type="number" min="0" step="0.01" data-quick-price="${escapeHtml(t.id)}" placeholder="حدد سعر التحليل"><button type="button" class="button button-secondary" data-save-quick-price="${escapeHtml(t.id)}">حفظ السعر</button></div>`
      : '<small class="price-missing">السعر لم يحدده مالك المعمل بعد</small>'):'';
    return `<div class="catalog-item"><input type="checkbox" data-test="${escapeHtml(t.id)}" id="test-${escapeHtml(t.id)}" ${checked?'checked':''} aria-label="${escapeHtml(t.name)}"><label for="test-${escapeHtml(t.id)}"><strong>${escapeHtml(t.name)}</strong><small>${escapeHtml(t.code)}${t.category?' · '+escapeHtml(t.category):''}${!price?' · بدون سجل سعر — يُعامل بصفر تشغيليًا':''}</small></label><strong>${money(price?.selling_price??0)}</strong>${priceSetup}</div>`;
  }).join(''):'<p class="muted">لا توجد تحاليل مطابقة لبحثك.</p>';
  host.querySelectorAll('[data-test]').forEach(input=>input.addEventListener('change',()=>toggleTest(input.dataset.test,input.checked)));
  host.querySelectorAll('[data-save-quick-price]').forEach(button=>button.addEventListener('click',()=>saveQuickCatalogPrice(button)));
  updateTotals();
}
async function saveQuickCatalogPrice(button){
  if(state.tenant?.accountType!=='owner'){notice('تحديد أسعار التحاليل متاح لمالك المعمل فقط.',true);return;}
  const testId=button.dataset.saveQuickPrice,input=$('catalogList').querySelector('[data-quick-price="'+CSS.escape(testId)+'"]');
  const raw=input?.value;
  if(raw===''||raw==null||!Number.isFinite(Number(raw))||Number(raw)<0){notice('اكتب سعرًا صحيحًا للتحليل.',true);input?.focus();return;}
  busy(button,true,'جارٍ حفظ السعر…');
  try{
    await setCurrentPrice({tenantId:state.tenant.id,testId,sellingPrice:Number(raw)});
    const prices=await listCurrentPrices({tenantId:state.tenant.id,branchId:state.branch.id,testIds:[testId]});
    const price=prices.find(row=>row.test_id===testId);
    if(price)state.prices.set(testId,price);
    renderCatalog();
    notice('تم حفظ سعر التحليل وإتاحته للاستقبال.');
  }catch(error){notice(error.message||'تعذر حفظ سعر التحليل.',true);}
  finally{busy(button,false);}
}
async function toggleTest(id,checked){
  if(checked){
    try{let params=state.parameters.get(id);if(!params){params=await listTestParameters({tenantId:state.tenant.id,branchId:state.branch.id,testId:id});state.parameters.set(id,params);}
      if(!params.length)throw new Error('هذا التحليل لا يحتوي على معاملات فنية نشطة، لذلك لا يمكن طلبه.');
      state.selected.add(id);
    }catch(error){state.selected.delete(id);renderCatalog();notice(error.message||'تعذر اختيار التحليل.',true);return;}
  }else state.selected.delete(id);
  updateTotals();
}
function renderSelectedTests(){
  const host=$('selectedTestsList');
  if(!host)return;
  const selected=state.catalog.filter(test=>state.selected.has(test.id));
  host.innerHTML=selected.length?selected.map(test=>{
    const price=state.prices.get(test.id);
    return `<div class="selected-test-row"><div class="selected-test-main"><strong>${escapeHtml(test.name)}</strong><small>${escapeHtml(test.code)} · ${escapeHtml(test.category||'')}</small></div><strong class="selected-test-price">${money(price?.selling_price??0)}</strong><button type="button" class="button button-ghost selected-test-remove" data-remove-selected="${escapeHtml(test.id)}" aria-label="إزالة ${escapeHtml(test.name)}">إزالة</button></div>`;
  }).join(''):'<p class="muted">لم يتم اختيار تحاليل بعد. اختر التحاليل من القائمة.</p>';
  host.querySelectorAll('[data-remove-selected]').forEach(button=>button.addEventListener('click',()=>{
    state.selected.delete(button.dataset.removeSelected);
    renderCatalog();
  }));
}
function updateTotals(){
  let gross=0;for(const id of state.selected)gross+=Number(state.prices.get(id)?.selling_price||0);
  const discount=Number($('discount').value||0),net=gross-discount,paid=Number($('initialPayment').value||0),remaining=net-paid;
  $('grossTotal').textContent=money(gross);$('netTotal').textContent=money(net);$('remainingTotal').textContent=money(remaining);
  $('selectedCount').textContent=state.selected.size?`تم اختيار ${state.selected.size} تحليل`:'لم يتم اختيار تحاليل';
  const valid=state.patient&&state.workday&&state.selected.size>0&&state.staff.length>0&&Number.isFinite(discount)&&discount>=0&&discount<=gross&&Number.isFinite(paid)&&paid>=0&&paid<=net;
  $('createVisit').disabled=!valid||state.busy;
  renderSelectedTests();
}
let searchTimer;
async function searchPatients(){
  const term=$('patientSearch').value.trim();
  if(term.length<2){$('patientMatches').innerHTML='<p class="muted">اكتب حرفين على الأقل لبدء البحث.</p>';return;}
  $('patientMatches').innerHTML='<p class="muted">جارٍ البحث…</p>';
  try{
    const rows=await findPatients({tenantId:state.tenant.id,branchId:state.branch.id,search:term});
    $('patientMatches').innerHTML=rows.length?rows.map(p=>`<div class="match"><div><strong>${escapeHtml([p.title,p.full_name].filter(Boolean).join(' '))}</strong><small>${escapeHtml(p.phone||'بدون هاتف')} · كود ${escapeHtml(p.patient_number||'—')}</small></div><button class="button button-secondary" type="button" data-patient="${escapeHtml(p.id)}" role="option" tabindex="0">اختيار المريض</button></div>`).join(''):'<p class="muted">لم يتم العثور على مريض. يمكنك تسجيله كمريض جديد.</p>';
    for(const button of $('patientMatches').querySelectorAll('[data-patient]'))button.addEventListener('click',()=>{const patient=rows.find(p=>p.id===button.dataset.patient);setPatient(patient);notice('تم اختيار المريض.');});
  }catch(error){$('patientMatches').innerHTML='<p class="muted">تعذر البحث: '+escapeHtml(error.message||'خطأ غير معروف')+'</p>';}
}
function syncAgeFromDob(){
  const value=$('patientDob').value;
  if(value){
    const birth=new Date(value+'T00:00:00');
    const today=new Date();today.setHours(0,0,0,0);
    if(Number.isNaN(birth.getTime())||birth>today){
      $('patientDob').setCustomValidity('تاريخ الميلاد غير صحيح أو في المستقبل.');
      return false;
    }
  }
  $('patientDob').setCustomValidity('');
  return true;
}
async function searchPotentialHistoricalRecords(){
 const name=$('patientName').value.trim(),panel=$('newPatientHistoricalSuggestions'),host=$('newPatientHistoricalList');
 state.pendingHistoricalLinkIds.clear();
 if(name.length<3){panel.hidden=true;host.replaceChildren();return;}
 if(globalThis.navigator?.onLine===false){panel.hidden=false;host.textContent='البحث عن التاريخ القديم يحتاج اتصالًا بالإنترنت؛ يمكنك متابعة التسجيل دون ربط أي سجل.';return;}
 panel.hidden=false;host.textContent='جارٍ البحث عن سجلات تاريخية محتملة…';
 try{
  const rows=await listHistoricalResults({tenantId:state.tenant.id,branchId:state.branch.id,search:name,limit:40});
  if($('patientName').value.trim()!==name)return;
  host.replaceChildren();
  if(!rows.length){host.textContent='لم نعثر على نتائج تاريخية بهذا الاسم في الفرع الحالي.';return;}
  for(const row of rows){
   const card=document.createElement('article');card.className='historical-result-card';
   const title=document.createElement('strong');title.textContent=row.patient_name_snapshot+' · '+row.test_name_snapshot+' · '+row.result_date;card.append(title);
   const meta=document.createElement('small');meta.textContent=(row.patient_age_raw?'العمر وقتها: '+row.patient_age_raw+' '+(row.patient_age_unit||'')+' · ':'')+(row.patient_id?'مرتبط بالفعل بملف مريض آخر/مسجل':'سجل تاريخي غير مربوط بمريض');card.append(meta);
   card.append(renderHistoricalResultValues(row.result_data));
   if(!row.patient_id){
    const label=document.createElement('label');label.className='historyMatch';
    const checkbox=document.createElement('input');checkbox.type='checkbox';checkbox.value=row.id;
    checkbox.addEventListener('change',()=>{if(checkbox.checked)state.pendingHistoricalLinkIds.add(row.id);else state.pendingHistoricalLinkIds.delete(row.id);});
    const text=document.createElement('span');text.textContent='تأكدت أن هذا السجل يخص نفس الشخص — اربطه بعد حفظ المريض';
    label.append(checkbox,text);card.append(label);
   }else{
    const warning=document.createElement('small');warning.textContent='هذا السجل مرتبط بالفعل بملف مريض؛ راجع البحث عن المرضى المسجلين بدل إنشاء ملف مكرر.';card.append(warning);
   }
   host.append(card);
  }
 }catch(error){host.textContent=error.message||'تعذر البحث عن السجلات التاريخية.';}
}
async function addNewPatient(button){
  const fullName=$('patientName').value.trim();if(!fullName){notice('اكتب اسم المريض أولًا.',true);$('patientName').focus();return;}
  const phone=$('patientPhone').value.trim()||null;
  const sex=$('patientSex').value;if(!sex){notice('حدد النوع: ذكر أو أنثى.',true);$('patientSex').focus();return;}
  const dateOfBirth=$('patientDob').value||null;
  const ageRaw=$('patientAge').value,age=ageRaw===''?null:Number(ageRaw),unit=$('patientAgeUnit').value;
  const max=unit==='days'?43800:unit==='months'?1440:120;
  if(!syncAgeFromDob()){notice('راجع تاريخ الميلاد؛ يمكن تركه فارغًا.',true);$('patientDob').focus();return;}
  if(age===null||!Number.isFinite(age)||age<0||age>max){notice('اكتب عمر المريض وحدد وحدته: سنة أو شهر أو يوم.',true);$('patientAge').focus();return;}
  busy(button,true,'جارٍ حفظ المريض…');
  try{
    const patient=await createPatient({tenantId:state.tenant.id,branchId:state.branch.id,patient:{
      fullName,title:$('patientTitle').value.trim()||null,phone,dateOfBirth,ageValue:age,ageUnit:unit,patientNumber:$('patientNumberPreview').value,
      sex,createdByStaffId:currentStaff()
    }});
    let linkedHistorical=0,linkWarning='';
    const confirmedIds=[...state.pendingHistoricalLinkIds].slice(0,200);
    if(confirmedIds.length){
      if(patient.offline_pending)linkWarning=' لم يتم ربط النتائج القديمة لعدم وجود اتصال؛ ستظل غير مربوطة.';
      else try{linkedHistorical=await confirmHistoricalPatientLink({tenantId:state.tenant.id,branchId:state.branch.id,patientId:patient.id,historicalResultIds:confirmedIds});}
      catch(error){linkWarning=' تم تسجيل المريض، لكن تعذر ربط بعض النتائج التاريخية؛ ظلت محفوظة دون تغيير.';
      }
    }
    state.pendingHistoricalLinkIds.clear();
    setPatient(patient);$('patientSearch').value='';$('patientMatches').replaceChildren();$('newPatientForm').reset();syncAgeFromDob();
    $('newPatientHistoricalSuggestions').hidden=true;$('newPatientHistoricalList').replaceChildren();
    $('patientNumberPreview').value=makeCode('P');
    if(patient.offline_pending){$('pendingSyncNotice').hidden=false;notice('تم حفظ المريض محليًا. ستتم مزامنته وربط الزيارة به بعد عودة الاتصال.'+linkWarning);}
    else notice(linkedHistorical?'تم تسجيل المريض وربط '+linkedHistorical+' سجل تاريخي بعد تأكيدك.'+linkWarning:'تم تسجيل المريض واختياره بنجاح.'+linkWarning);
  }catch(error){notice(error.message||'تعذر تسجيل المريض.',true);}finally{busy(button,false);updateTotals();}
}
async function clearIntake(){
  state.patient=null;state.selected.clear();state.parameters.clear();state.pendingHistoricalLinkIds.clear();setPatient(null);
  $('patientSearch').value='';$('patientMatches').innerHTML='<p class="muted">ابدأ البحث لاختيار مريض مسجل.</p>';
  $('newPatientForm').reset();syncAgeFromDob();$('newPatientHistoricalSuggestions').hidden=true;$('newPatientHistoricalList').replaceChildren();$('newPatientDetails').open=false;$('catalogSearch').value='';
  $('referredBy').value='';$('doctorName').value='';$('doctorTitle').value='';$('visitNotes').value='';$('discount').value='0';$('initialPayment').value='0';$('initialPaymentMethod').value='cash';
  $('postSaveActions').hidden=true;$('paymentReceipt').hidden=true;await newReferenceCodes();renderCatalog();$('patientSearch').focus();
}
async function submitVisit(button){
  if(state.busy)return;
  if(!state.patient){notice('اختر مريضًا أولًا.',true);return;}
  if(!state.workday){notice('يجب فتح يوم العمل قبل تسجيل الزيارات.',true);return;}
  if(!state.selected.size){notice('اختر تحليلًا واحدًا على الأقل.',true);return;}
  const gross=[...state.selected].reduce((sum,id)=>sum+Number(state.prices.get(id)?.selling_price||0),0);
  const discount=Number($('discount').value||0),paid=Number($('initialPayment').value||0);
  if(!Number.isFinite(discount)||discount<0||discount>gross||!Number.isFinite(paid)||paid<0||paid>gross-discount){notice('راجع قيمة الخصم والمدفوع؛ المدفوع لا يجوز أن يتجاوز صافي الفاتورة.',true);return;}
  if(state.visitNumberPromise)await state.visitNumberPromise;
  const visitNumber=$('visitNumber').value||makeCode('V');state.busy=true;updateTotals();busy(button,true,'جارٍ حفظ الزيارة والفاتورة…');
  try{
    const localVisitId=crypto.randomUUID();
    const patientSnapshot={...state.patient};
    const localVisit={
      id:localVisitId,tenant_id:state.tenant.id,branch_id:state.branch.id,patient_id:state.patient.id,
      workday_id:state.workday.id,visit_number:visitNumber,visit_work_date:state.workday.work_date,
      status:'open',is_published:false,created_at:new Date().toISOString(),patient_name:[patientSnapshot.title,patientSnapshot.full_name].filter(Boolean).join(' '),patients:patientSnapshot,
    };
    const localVisitTests=[...state.selected].map(testId=>{
      const test=state.catalog.find(row=>row.id===testId),price=state.prices.get(testId);
      const parameters=(state.parameters.get(testId)||[]).filter(row=>row.is_active).map(row=>({
        ...row,code:row.parameter_code,name:row.parameter_name,value_type:row.value_type,
        reference_ranges:row.reference_ranges,choices:row.choices||[],is_required:row.is_required,
        result_source:row.result_source||'manual',formula:row.formula,
      }));
      return {
        id:crypto.randomUUID(),visit_id:localVisitId,test_id:testId,test_code_snapshot:test?.code||'',
        test_name_snapshot:test?.name||'تحليل',price_snapshot:Number(price?.selling_price||0),
        technical_snapshot:{test_kind:test?.test_kind||'individual',parameters},
        status:'pending',created_at:new Date().toISOString(),visits:{...localVisit,patients:patientSnapshot},
        tests_catalog:{test_kind:test?.test_kind||'individual'},
      };
    });
    const catalogDependencies=[...state.selected].flatMap(testId=>{
      const test=state.catalog.find(row=>row.id===testId);
      const parameters=state.parameters.get(testId)||[];
      return [test?.local_operation_id,...parameters.map(row=>row.local_operation_id)].filter(Boolean);
    });
    const intakeDependencies=[state.patient.pendingOperationId,state.workday.local_open_operation_id,...catalogDependencies].filter(Boolean);
    const result=await createVisitIntake({
      tenantId:state.tenant.id,branchId:state.branch.id,patientId:state.patient.id,visitNumber,staffId:currentStaff(),
      testIds:[...state.selected],discountAmount:discount,initialPayment:paid,paymentMethod:$('initialPaymentMethod').value,
      referredBy:[$('doctorTitle').value.trim(),$('doctorName').value.trim()].filter(Boolean).join(' ')||$('referredBy').value.trim()||null,notes:$('visitNotes').value.trim()||null,
      expectedPrices:[...state.selected].map(id=>{const price=state.prices.get(id);return {test_id:id,id:price?.id??null,selling_price:Number(price?.selling_price??0)};}),
      dependsOn:[...new Set(intakeDependencies)],
      localVisit,localVisitTests
    });
    if(result?.queued){
      state.lastVisit={visitId:result.localVisitId||localVisit.id,visitNumber,patientId:state.patient.id,patientName:[state.patient.title,state.patient.full_name].filter(Boolean).join(' '),local:true,operationId:result.operationId};
      $('pendingSyncNotice').hidden=false;$('postSaveTitle').textContent='تم حفظ الزيارة محليًا — جاهزة لتسجيل النتائج';$('postSaveDetail').textContent='تم ربط المريض والزيارة والتحاليل محليًا. يمكنك الانتقال لشاشة النتائج والحفظ والطباعة كمسودة دون اتصال.';
      $('goToResults').hidden=false;$('goToResults').textContent='فتح النتائج دون اتصال';$('newPatientAfterSave').textContent='تسجيل مريض جديد';$('postSaveActions').hidden=false;
      notice(`تم حفظ الزيارة ${visitNumber} محليًا مع ${localVisitTests.length} تحليل. انتقل الآن لتسجيل النتائج.`);
    }else{
      const visitId=result.visitId||result;
      state.lastVisit={visitId,visitNumber,patientId:state.patient.id,patientName:[state.patient.title,state.patient.full_name].filter(Boolean).join(' ')};
      $('postSaveTitle').textContent='تم حفظ الزيارة والفاتورة بنجاح';
      $('postSaveDetail').textContent=`المريض: ${[state.patient.title,state.patient.full_name].filter(Boolean).join(' ')} · الزيارة: ${visitNumber} · المتبقي: ${money(gross-discount-paid)}`;
      $('goToResults').hidden=false;$('newPatientAfterSave').textContent='تسجيل مريض جديد';$('postSaveActions').hidden=false;
      if(paid>0)showPaymentReceipt({patientName:[state.patient.title,state.patient.full_name].filter(Boolean).join(' '),visitNumber,amount:paid,method:$('initialPaymentMethod').value,staffName:state.staff.find(s=>s.id===currentStaff())?.display_name});
      notice(`تم تسجيل الزيارة رقم ${visitNumber} وإضافة ${state.selected.size} تحليلًا.`);
      await loadRecent();await loadBalances();
    }
    const doctorName=$('doctorName').value.trim(),doctorTitle=$('doctorTitle').value.trim();
    if(doctorName){try{await rememberDoctor({tenantId:state.tenant.id,branchId:state.branch.id,displayName:doctorName,title:doctorTitle});await loadDoctorDirectory();}catch(error){notice('تم حفظ الزيارة، لكن تعذر حفظ الطبيب في قائمة الاقتراحات: '+(error.message||''),true);}}
    state.selected.clear();renderCatalog();await newReferenceCodes();$('discount').value='0';$('initialPayment').value='0';$('initialPaymentMethod').value='cash';$('referredBy').value='';$('doctorName').value='';$('doctorTitle').value='';$('visitNotes').value='';
    if(!result?.queued){$('newPatientDetails').open=false;}
    updateTotals();$('postSaveActions').scrollIntoView({behavior:'smooth',block:'center'});
  }catch(error){notice(error.message||'تعذر تسجيل الزيارة. لم يتم تأكيد حفظ الفاتورة.',true);}
  finally{state.busy=false;busy(button,false);updateTotals();}
}
async function loadBalances(){
  const host=$('balancesList');if(!state.branch){host.textContent='اختر الفرع أولًا.';return;}
  if(navigator.onLine===false){host.innerHTML='<p class="muted">عرض المديونيات يحتاج اتصالًا؛ لم نعرض أرصدة محلية قد تكون غير مكتملة.</p>';return;}
  host.innerHTML='<p class="muted">جارٍ تحميل الأرصدة…</p>';
  try{
    const rows=await listBranchOutstandingBalances({tenantId:state.tenant.id,branchId:state.branch.id,limit:50});
    if(!rows.length){host.innerHTML='<p class="muted">لا توجد أرصدة مستحقة لهذا الفرع.</p>';return;}
    host.innerHTML=rows.map(row=>`<div class="match balance-card" data-balance-visit="${escapeHtml(row.visit_id)}" data-balance="${Number(row.balance)}" data-patient-name="${escapeHtml(row.patient_name)}" data-visit-number="${escapeHtml(row.visit_number)}"><div><strong>${escapeHtml(row.patient_name)}</strong><small>زيارة ${escapeHtml(row.visit_number)} · الفاتورة ${money(row.net_total)} · المدفوع ${money(row.paid_total)} · المتبقي <b>${money(row.balance)}</b></small></div><div class="balance-actions"><label>مبلغ التحصيل<input class="balance-amount" type="number" min="0.01" max="${Number(row.balance)}" step="0.01" placeholder="${Number(row.balance).toFixed(2)}"></label><label>طريقة الدفع<select class="balance-method"><option value="cash">نقدي</option><option value="card">بطاقة</option><option value="wallet">محفظة إلكترونية</option><option value="bank_transfer">تحويل بنكي</option><option value="other">أخرى</option></select></label><button class="button button-secondary collect-balance" type="button" ${!state.workday||!currentStaff()?'disabled':''}>تحصيل دفعة</button></div></div>`).join('');
  }catch(error){host.innerHTML='<p class="muted">تعذر تحميل المديونيات: '+escapeHtml(error.message||'خطأ غير معروف')+'</p>';}
}
async function collectBalance(button){
  const card=button.closest('[data-balance-visit]');if(!card)return;
  const amount=Number(card.querySelector('.balance-amount').value),remaining=Number(card.dataset.balance);
  if(!Number.isFinite(amount)||amount<=0||amount>remaining){notice('أدخل مبلغًا أكبر من صفر ولا يتجاوز الرصيد المتبقي.',true);return;}
  if(!state.workday){notice('افتح يوم العمل قبل تسجيل التحصيل.',true);return;}
  if(!currentStaff()){notice('لا توجد هوية موظف نشطة مرتبطة بهذا الحساب.',true);return;}
  busy(button,true,'جارٍ تسجيل التحصيل…');
  try{
    const method=card.querySelector('.balance-method').value;
    const payment=await recordPayment({tenantId:state.tenant.id,branchId:state.branch.id,visitId:card.dataset.balanceVisit,amount,paymentMethod:method,staffId:currentStaff()});
    if(payment?.queued){notice('تم وضع التحصيل في قائمة المزامنة؛ لا تطبع إيصالًا نهائيًا قبل تأكيد الخادم.');$('pendingSyncNotice').hidden=false;return;}
    showPaymentReceipt({patientName:card.dataset.patientName,visitNumber:card.dataset.visitNumber,amount,method,staffName:state.staff.find(s=>s.id===currentStaff())?.display_name,paymentId:typeof payment==='string'?payment:payment?.id});
    notice('تم تسجيل الدفعة وتحديث رصيد الزيارة.');await loadBalances();
  }catch(error){notice(error.message||'تعذر تسجيل الدفعة. لم يتم تأكيد التحصيل.',true);}finally{busy(button,false);}
}
async function loadRecent(){
  const host=$('recentVisits');if(!state.branch){host.innerHTML='<p class="muted">اختر الفرع لعرض الزيارات.</p>';return;}
  if(navigator.onLine===false){
    const rows=(await getCachedRows('visits',{tenantId:state.tenant.id,branchId:state.branch.id})).sort((a,b)=>String(b.created_at||'').localeCompare(String(a.created_at||''))).slice(0,12);
    host.innerHTML=rows.length?rows.map(v=>`<div class="visit-row"><div><strong>${escapeHtml(v.patient_name||'مريض')}</strong><small>زيارة ${escapeHtml(v.visit_number)} · ${escapeHtml(v.visit_work_date||'محفوظة محليًا')}</small></div><span class="muted">${escapeHtml(v.status||'بانتظار المزامنة')}</span></div>`).join(''):'<p class="muted">لا توجد زيارات محفوظة محليًا.</p>';return;
  }
  const {data,error}=await getSupabaseClient().from('visits').select('id,tenant_id,branch_id,visit_number,visit_work_date,status,created_at,patients!inner(full_name,title)').eq('tenant_id',state.tenant.id).eq('branch_id',state.branch.id).order('created_at',{ascending:false}).limit(12);
  if(error){host.innerHTML='<p class="muted">تعذر تحديث الزيارات: '+escapeHtml(error.message||'خطأ في الاتصال')+'</p>';throw error;}
  await cacheRows('visits',(data||[]).map(v=>({...v,patient_name:[v.patients?.title,v.patients?.full_name].filter(Boolean).join(' ')||'مريض'})));
  host.innerHTML=data?.length?data.map(v=>`<div class="visit-row"><div><strong>${escapeHtml([v.patients?.title,v.patients?.full_name].filter(Boolean).join(' ')||'مريض')}</strong><small>زيارة ${escapeHtml(v.visit_number)} · ${escapeHtml(v.visit_work_date)} · ${escapeHtml(v.status)}</small></div><button class="button button-secondary open-visit-results" type="button" data-visit-id="${escapeHtml(v.id)}">فتح النتائج</button></div>`).join(''):'<p class="muted">لا توجد زيارات مسجلة حتى الآن.</p>';
}
function goToResults(visitId=state.lastVisit?.visitId){
  if(!visitId){notice('لا يوجد رقم زيارة مؤكد لفتح النتائج.',true);return;}
  const url=new URL('results-workbench.html',location.href);url.searchParams.set('visit_id',visitId);location.href=url.href;
}
function setReceptionView(view){
 const panels={intake:$('intakePanel'),recent:$('recentPanel'),balances:$('balancePanel')};
 if(!panels[view])view='intake';
 Object.entries(panels).forEach(([key,panel])=>{if(panel)panel.hidden=key!==view||(key==='intake'&&(!state.workday||!state.staff.length));});
 const receipt=$('paymentReceipt');if(receipt&&receipt.dataset.receiptReady==='true')receipt.hidden=view!=='balances';
 document.querySelectorAll('[data-reception-view]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.receptionView===view)));
}
document.querySelector('.reception-section-nav')?.addEventListener('click',event=>{const button=event.target.closest('[data-reception-view]');if(button)setReceptionView(button.dataset.receptionView);});
function focusNewPatient(){ $('newPatientDetails').open=true; $('patientName').focus(); }
function bindKeyboard(){
  $('patientDob').addEventListener('change',syncAgeFromDob);
  $('doctorName').addEventListener('change',()=>{
    const match=state.doctors.find(row=>row.display_name.toLocaleLowerCase()=== $('doctorName').value.trim().toLocaleLowerCase());
    if(match&&!$('doctorTitle').value)$('doctorTitle').value=match.title||'';
  });
  $('patientName').addEventListener('input',()=>{clearTimeout(state.historicalSuggestionTimer);state.pendingHistoricalLinkIds.clear();state.historicalSuggestionTimer=setTimeout(()=>searchPotentialHistoricalRecords(),350);});
  $('newPatientDetails').addEventListener('toggle',()=>{if($('newPatientDetails').open)requestAnimationFrame(()=>$('patientName').focus());});
  $('newPatientForm').addEventListener('keydown',e=>{
    if(e.key!=='Enter'||e.target.matches('textarea,button,input[type="submit"],input[type="button"],input[type="checkbox"],input[type="radio"]'))return;
    const fields=[...$('newPatientForm').querySelectorAll('input:not([type="hidden"]):not([disabled]):not([readonly]),select:not([disabled]),textarea:not([disabled])')].filter(el=>el.getClientRects().length);
    const index=fields.indexOf(e.target);if(index<0)return;
    e.preventDefault();e.stopPropagation();const next=fields[index+1];if(next){next.focus();return;}const submit=$('createPatient');if(submit&&!submit.disabled)$('newPatientForm').requestSubmit(submit);else submit?.focus();
  });
  $('newPatientForm').addEventListener('submit',e=>{e.preventDefault();addNewPatient($('createPatient'));});
  $('patientMatches').addEventListener('keydown',e=>{if(e.key==='Escape')$('patientSearch').focus();});
  $('catalogList').addEventListener('keydown',e=>{
    if(e.key==='Enter'&&e.target.matches('input[type="checkbox"]')){e.preventDefault();e.target.checked=!e.target.checked;e.target.dispatchEvent(new Event('change',{bubbles:true}));return;}
    if(!['ArrowDown','ArrowUp'].includes(e.key))return;
    const inputs=[...$('catalogList').querySelectorAll('input[type="checkbox"]:not(:disabled)')],index=inputs.indexOf(e.target);
    if(index<0)return;e.preventDefault();inputs[Math.max(0,Math.min(inputs.length-1,index+(e.key==='ArrowDown'?1:-1)))].focus();
  });
  $('intakePanel').addEventListener('keydown',e=>{
    if(e.key==='Escape'&&$('patientHistoricalPanel').hidden===false){$('patientHistoricalPanel').hidden=true;$('showPatientHistory')?.focus();}
    if(e.key!=='Enter'||e.target.matches('textarea,input[type="search"],button,input[type="checkbox"],input[type="radio"],input[type="file"]'))return;
    if(e.target.matches('input:not([type="hidden"]),select')){
      const fields=[...$('intakePanel').querySelectorAll('input:not([type="hidden"]):not([disabled]):not([readonly]):not([type="search"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]),select:not([disabled]),button:not([disabled])')].filter(el=>el.getClientRects().length&&el.type!=='button');
      const index=fields.indexOf(e.target);if(index<0)return;const next=fields[index+1]||null;
      if(next){e.preventDefault();next.focus();return;}
      if(!$('createVisit').disabled){e.preventDefault();$('createVisit').click();}
    }
  });
}
$('loginForm').addEventListener('submit',async e=>{e.preventDefault();const button=e.currentTarget.querySelector('button[type="submit"]');busy(button,true,'جارٍ تسجيل الدخول…');try{await signInWithEmail($('email').value,$('password').value);await start();}catch(error){notice(error.message||'تعذر تسجيل الدخول.',true);}finally{busy(button,false);}});
$('signOut').addEventListener('click',async()=>{try{state.stopSync?.();await signOut();await start();}catch(error){notice(error.message||'تعذر تسجيل الخروج.',true);}});
$('createPatient').addEventListener('click',e=>{e.preventDefault();addNewPatient(e.currentTarget);});
$('createVisit').addEventListener('click',e=>submitVisit(e.currentTarget));
$('patientSearch').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(searchPatients,300);});
$('patientSearch').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();searchPatients();}});
$('catalogSearch').addEventListener('input',renderCatalog);
$('discount').addEventListener('input',updateTotals);$('initialPayment').addEventListener('input',updateTotals);
$('resetSelection').addEventListener('click',()=>{state.selected.clear();renderCatalog();});
$('clearIntake').addEventListener('click',clearIntake);
$('cancelNewPatient').addEventListener('click',()=>{$('newPatientDetails').open=false;$('newPatientForm').reset();});
$('refreshRecent').addEventListener('click',()=>loadRecent().catch(e=>notice(e.message||'تعذر تحديث الزيارات.',true)));
$('refreshBalances').addEventListener('click',()=>loadBalances());
$('printPaymentReceipt').addEventListener('click',()=>window.print());
$('balancesList').addEventListener('click',e=>{const button=e.target.closest('.collect-balance');if(button)collectBalance(button);});
$('recentVisits').addEventListener('click',e=>{const button=e.target.closest('.open-visit-results');if(button)goToResults(button.dataset.visitId);});
$('goToResults').addEventListener('click',()=>goToResults());
$('newPatientAfterSave').addEventListener('click',()=>{clearIntake();focusNewPatient();});
$('initialPayment').addEventListener('change',updateTotals);
bindKeyboard();
try{await start();}catch(error){notice(error.message||'تعذر تهيئة شاشة الاستقبال.',true);}

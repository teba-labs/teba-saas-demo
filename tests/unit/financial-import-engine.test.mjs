import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../../modules/dashboard/financial-import-engine.js',import.meta.url),'utf8');
const engine=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const headers=['الشهر','الإيرادات','المصروفات','عدد الحالات','عدد التحاليل','الفرع'];
const mapping=engine.suggestFinancialMapping(headers);
assert.equal(mapping.find(x=>x.header==='الشهر').fieldKey,'period_date');
assert.equal(mapping.find(x=>x.header==='الإيرادات').fieldKey,'revenue');
assert.equal(mapping.find(x=>x.header==='المصروفات').fieldKey,'expenses');
assert.equal(mapping.find(x=>x.header==='عدد الحالات').fieldKey,'cases');
assert.equal(mapping.find(x=>x.header==='عدد التحاليل').fieldKey,'tests_count');
assert.equal(mapping.find(x=>x.header==='الفرع').fieldKey,'branch_name');
const analysis=engine.analyzeFinancialRows({headers,rows:[['2023-02',900,300,18,45,'فرع ألف'],['2024-01',1000,400,20,50,'فرع ألف']],mapping});
assert.equal(analysis.ready,true);
assert.equal(analysis.records.length,8);
assert.equal(analysis.duplicateRows,0);
const report=engine.buildGenericHistoricalReport(analysis.records.map(x=>({...x,branch_id:'branch-a'})));
assert.equal(report.totals.revenue,1900);
assert.equal(report.totals.expenses,700);
assert.equal(report.totals.cases,38);
assert.equal(report.totals.tests,95);
assert.equal(report.totals.profit,1200);
assert.equal(report.monthly.length,2);
assert.equal(report.monthlyPlan.month,'2024-02');
assert.equal(report.monthlyPlan.revenue,900);
assert.equal(report.monthlyPlan.cases,18);
assert.equal(report.monthlyPlan.years,1);
const splitHeaders=['السنة','الشهر','الإيرادات','المصروفات'];
const splitMapping=engine.suggestFinancialMapping(splitHeaders);
assert.equal(splitMapping.find(x=>x.header==='السنة').fieldKey,'year');
assert.equal(splitMapping.find(x=>x.header==='الشهر').fieldKey,'month');
const split=engine.analyzeFinancialRows({headers:splitHeaders,mapping:splitMapping,rows:[[2022,7,1500,600],[2023,7,1800,700]]});
assert.equal(split.ready,true);
assert.equal(split.records[0].period_date,'2022-07-01');
assert.equal(split.records[2].period_date,'2023-07-01');
const excelSerial=engine.normalizeFinancialDate(45292);
assert.equal(excelSerial,'2024-01-01');
const normalizedHeaders=['التاريخ','نوع الحركة','المبلغ','العدد','اسم التحليل','تكلفة الوحدة','سعر البيع'];
const normalizedMapping=engine.suggestFinancialMapping(normalizedHeaders);
const normalized=engine.analyzeFinancialRows({headers:normalizedHeaders,mapping:normalizedMapping,rows:[['2024-01-15','الإيرادات',1200,'','','',''],['2024-01-15','المصروفات',500,'','','',''],['2024-01-15','عدد الحالات','',24,'','',''],['2024-01-15','تحليل CBC',100,1,'CBC',35,100]]});
assert.equal(normalized.ready,true);
const normalizedReport=engine.buildGenericHistoricalReport(normalized.records);
assert.equal(normalizedReport.totals.revenue,1200);
assert.equal(normalizedReport.totals.expenses,500);
assert.equal(normalizedReport.totals.cases,24);
assert.equal(normalizedReport.items[0].name,'CBC');
assert.equal(normalizedReport.items[0].trueCost,500);
assert.equal(normalizedReport.items[0].profit,-400);
const priceHeaders=['اسم التحليل','تكلفة الوحدة','سعر البيع','الوزن'];
const priceMapping=engine.suggestFinancialMapping(priceHeaders);
const priceList=engine.analyzeFinancialRows({headers:priceHeaders,mapping:priceMapping,rows:[['CBC',20,100,2]]});
assert.equal(priceList.ready,true);
assert.equal(priceList.records[0].metric_key,'test_price');
assert.equal(priceList.records[0].period_date,null);
const datedPriceHeaders=['تاريخ','اسم التحليل','تكلفة الوحدة','سعر البيع'];
const datedPriceMapping=engine.suggestFinancialMapping(datedPriceHeaders);
const datedPrice=engine.analyzeFinancialRows({headers:datedPriceHeaders,mapping:datedPriceMapping,rows:[['2024-01-01','CBC',22,110]]});
assert.equal(datedPrice.ready,true);
assert.equal(datedPrice.records[0].metric_key,'test_price');
assert.equal(datedPrice.records[0].period_date,'2024-01-01');
const activityHeaders=['التاريخ','نوع الحركة','المبلغ','العدد','اسم التحليل'];
const activityMapping=engine.suggestFinancialMapping(activityHeaders);
const activity=engine.analyzeFinancialRows({headers:activityHeaders,mapping:activityMapping,rows:[['2024-01-15','tests_count','',10,'CBC'],['2024-01-15','expenses',500,'','']]});
const costReport=engine.buildGenericHistoricalReport([...priceList.records,...activity.records]);
assert.equal(costReport.totals.variableCost,200);
assert.equal(costReport.totals.fixedCost,300);
assert.equal(costReport.totals.pointValue,15);
assert.equal(costReport.items[0].trueCost,50);
assert.equal(costReport.items[0].trueProfitUnit,50);
assert.equal(costReport.items[0].trueTotalProfit,500);
const duplicate=engine.analyzeFinancialRows({headers,mapping,rows:[['2024-01',100,50,10,20,'A'],['2024-01',100,50,10,20,'A']]});
assert.equal(duplicate.duplicateRows,4);
const headerDetection=engine.detectFinancialHeader([['تقرير مالي','','',''],['ملخص','2025','',''],['التاريخ','الإيرادات','المصروفات','عدد الحالات'],['2025-01',1000,400,20]]);
assert.equal(headerDetection.index,2,'header detection must prefer recognized column labels over dense data rows');
const partial=engine.analyzeFinancialRows({headers,mapping,rows:[['2024-01',100,50,10,20,'A'],['2024-02','','','','','A']]});
assert.equal(partial.ready,true,'valid rows remain importable when another row is incomplete');
assert.equal(engine.normalizeFinancialDate('٢٨/١١/٢٠٢٦'),'2026-11-28');
assert.equal(engine.normalizeFinancialDate('31/01/2024'),'2024-01-31');
assert.equal(engine.normalizeFinancialDate('2024-01-15'),'2024-01-15','ISO dates must preserve their day');
assert.equal(engine.normalizeFinancialDate('2024/1/15'),'2024-01-15');
const arabicNumbers=engine.analyzeFinancialRows({headers:['التاريخ','الإيرادات'],mapping:engine.suggestFinancialMapping(['التاريخ','الإيرادات']),rows:[['٢٨/١١/٢٠٢٦','١٬٢٣٤٫٥٠']]});
assert.equal(arabicNumbers.records[0].amount,1234.5);
const offsetAnalysis=engine.analyzeFinancialRows({headers,mapping,rows:[['2024-01',100,50,10,20,'A']],rowOffset:3});
assert.equal(offsetAnalysis.records[0]._rowNumber,4,'source row references must account for title rows before the header');
const invalidWide=engine.analyzeFinancialRows({headers:['التاريخ','الإيرادات'],mapping:engine.suggestFinancialMapping(['التاريخ','الإيرادات']),rows:[['2024-01','قيمة غير رقمية']]});
assert.equal(invalidWide.invalidNumbers,1,'invalid wide-format financial amounts must be reported');
const revisions=engine.preferPendingFinancialRows([
 {period_date:'2024-01-01',metric_key:'revenue',branch_id:'a',amount:100,is_active:true,pending_approval:false},
 {period_date:'2024-01-01',metric_key:'revenue',branch_id:'a',amount:125,is_active:false,pending_approval:true},
 {period_date:'2024-01-01',metric_key:'expenses',branch_id:'a',amount:50,is_active:true,pending_approval:false}
]);
assert.equal(revisions.length,2,'pending revisions replace only matching active rows in the review projection');
assert.equal(revisions.find(row=>row.metric_key==='revenue').amount,125);
const annualDetailHeaders=['السنة','الشهر','الوصف','الإيرادات','المصروفات'];
const annualDetailMapping=engine.suggestFinancialMapping(annualDetailHeaders);
const aggregateMix=engine.analyzeFinancialRows({headers,mapping,rows:[['2024-01',100,50,10,20,'A'],['الإجمالي',100,50,10,20,'A']]});
assert.equal(aggregateMix.aggregateRows,1,'sheet totals are excluded when detail rows are present');
assert.equal(engine.buildGenericHistoricalReport(aggregateMix.records).totals.revenue,100);
const aggregateOnly=engine.analyzeFinancialRows({headers:annualDetailHeaders,mapping:annualDetailMapping,rows:[[2024,1,'الإجمالي',100,40]]});
assert.equal(aggregateOnly.aggregateRows,0,'summary-only sheets remain importable as their own source');
assert.equal(aggregateOnly.ready,true);
const titledSummary=engine.analyzeFinancialRows({headers:annualDetailHeaders,mapping:annualDetailMapping,rows:[['ملخص السنة','','','',''],[2024,1,'الإجمالي',100,40]]});
assert.equal(titledSummary.aggregateRows,0,'a title row must not cause a summary-only sheet to lose its total');
assert.equal(titledSummary.ready,true);
const annualDetail=engine.analyzeFinancialRows({headers:annualDetailHeaders,mapping:annualDetailMapping,rows:[[2024,1,'تفاصيل',100,40],[2024,1,'الإجمالي',100,40]]});
assert.equal(annualDetail.aggregateRows,1,'aggregate labels in non-item columns are excluded across wide layouts');
const totalBilirubin=engine.analyzeFinancialRows({headers:['التاريخ','اسم التحليل','الإيرادات'],mapping:engine.suggestFinancialMapping(['التاريخ','اسم التحليل','الإيرادات']),rows:[['2024-01-01','Total Bilirubin',100]]});
assert.equal(totalBilirubin.aggregateRows,0,'a test name beginning with Total is not an aggregate row');
const mixedRevision=engine.preferPendingFinancialRows([
 {period_date:'2024-01-01',metric_key:'revenue',branch_id:'a',item_name:'CBC',amount:50,is_active:true,pending_approval:false},
 {period_date:'2024-01-01',metric_key:'revenue',branch_id:'a',item_name:'TSH',amount:60,is_active:true,pending_approval:false},
 {period_date:'2024-01-01',metric_key:'revenue',branch_id:'a',amount:110,is_active:true,pending_approval:false},
 {period_date:'2024-01-01',metric_key:'revenue',branch_id:'a',amount:120,is_active:false,pending_approval:true},
 {period_date:'2024-01-01',metric_key:'revenue',branch_id:'a',item_name:'CBC',amount:55,is_active:false,pending_approval:true}
]);
assert.equal(mixedRevision.length,2,'detail rows win over aggregate totals while unrelated detail rows remain');
assert.deepEqual(mixedRevision.map(row=>row.item_name).sort(),['CBC','TSH']);
const priceSheet=engine.classifyFinancialSheet({headers:priceHeaders,mapping:priceMapping,rows:[['CBC',20,100,2]]});
assert.equal(priceSheet.type,'price-list');
const financialSheet=engine.classifyFinancialSheet({headers,mapping,rows:[['2024-01',100,50,10,20,'A']]});
assert.equal(financialSheet.type,'period-summary');
const arabicYearMonth=engine.analyzeFinancialRows({headers:['السنة','الشهر','الإيرادات'],mapping:engine.suggestFinancialMapping(['السنة','الشهر','الإيرادات']),rows:[['٢٠٢٤','١','١٠٠']]});
assert.equal(arabicYearMonth.records[0].period_date,'2024-01-01');
assert.equal(arabicYearMonth.records[0].amount,100);

const freeTextHeaders=['التاريخ','البيان','المبلغ'];
const freeTextMapping=engine.suggestFinancialMapping(freeTextHeaders);
assert.equal(freeTextMapping[1].fieldKey,'metric_key');
const freeText=engine.analyzeFinancialRows({headers:freeTextHeaders,mapping:freeTextMapping,rows:[['2005-03-12','شراء كواشف ومستلزمات', '(1,250.50) EGP'],['2026-11-28','إيرادات مبيعات', '٢٬٥٠٠٫٧٥ ج.م']]});
assert.equal(freeText.ready,true,'free-text transaction descriptions with values should be importable');
const freeTextReport=engine.buildGenericHistoricalReport(freeText.records);
assert.equal(freeTextReport.totals.expenses,1250.5,'accounting negatives and purchase descriptions should be classified as expenses');
assert.equal(freeTextReport.totals.revenue,2500.75,'revenue descriptions and Arabic currency amounts should be recognized');
assert.equal(freeText.records[0].period_date,'2005-03-12','historical dates must not be constrained to a fixed recent-year range');
assert.equal(freeText.records[1].period_date,'2026-11-28');
const allYears=engine.analyzeFinancialWorkbook({SheetNames:['Archive_2005','Current_2026'],Sheets:{
 'Archive_2005':{__matrix:[['التاريخ','الإيرادات','المصروفات'],['2005-01',1000,400],['2005-02',1200,500]]},
 'Current_2026':{__matrix:[['التاريخ','الإيرادات','المصروفات'],['2026-11',3000,1200]]}
}});
assert.equal(allYears.summary.sheetCount,2);
assert.equal(allYears.summary.periodStart,'2005-01-01');
assert.equal(allYears.summary.periodEnd,'2026-11-01');
assert.equal(allYears.records.length,6,'every supported sheet should be analyzed, not only the first sheet');
const annualOnly=engine.analyzeFinancialRows({headers:['السنة','الإيرادات','المصروفات'],mapping:engine.suggestFinancialMapping(['السنة','الإيرادات','المصروفات']),rows:[['٢٠٠٥',120000,70000]]});
assert.equal(annualOnly.ready,true,'year-only totals must be accepted without requiring a month column');
assert.ok(annualOnly.records.every(row=>row.period_granularity==='year'));
const annualReport=engine.buildGenericHistoricalReport(annualOnly.records);
assert.equal(annualReport.monthly.length,0,'annual-only totals must not be shown as January values');
assert.equal(annualReport.annual[0].year,'2005');
assert.equal(annualReport.totals.profit,50000);

console.log('PASS generic financial workbook import: wide and normalized layouts, date parsing, duplicates, P&L, test profitability and seasonal monthly plan');

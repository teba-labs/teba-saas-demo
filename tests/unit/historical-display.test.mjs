import test from 'node:test';
import assert from 'node:assert/strict';
import { historicalResultEntries, historicalResultReportRows } from '../../modules/results/historical-display.js';

test('legacy historical parameter values are presented as readable label/value rows', () => {
  const rows = historicalResultEntries({
    format: 'legacy-historical-v1',
    value: '12.4',
    unit: 'mg/dL',
    reference_range: '5–15',
    parameters: { GLUCOSE: '92', CREATININE: { value: '0.8', unit: 'mg/dL' } },
    raw_original: { Patient: 'مريض', Result: '12.4' },
  });
  assert.deepEqual(rows, [
    { label: 'النتيجة', value: '12.4' },
    { label: 'GLUCOSE', value: '92' },
    { label: 'CREATININE', value: '0.8 mg/dL' },
    { label: 'الوحدة', value: 'mg/dL' },
    { label: 'المدى المرجعي', value: '5–15' },
  ]);
});

test('historical result fallback omits internal metadata and formats original row cells', () => {
  const rows = historicalResultEntries({
    format: 'legacy-historical-v1',
    raw_original: { 'اسم المريض': 'أحمد', 'نتيجة التحليل': 'سلبي' },
    raw_result_at: '10:00',
  });
  assert.deepEqual(rows, [
    { label: 'اسم المريض', value: 'أحمد' },
    { label: 'نتيجة التحليل', value: 'سلبي' },
  ]);
});

test('vertical legacy parameter rows retain their own unit and reference range', () => {
  const rows = historicalResultEntries({
    format: 'legacy-historical-v2',
    parameters: {
      Hb: { value: '12.1', unit: 'g/dL', reference_range: '12–16' },
      WBC: { value: '6.2', unit: '10^9/L', reference_range: '4–11' },
    },
  });
  assert.deepEqual(rows, [
    { label: 'Hb', value: '12.1 g/dL · المدى المرجعي: 12–16' },
    { label: 'WBC', value: '6.2 10^9/L · المدى المرجعي: 4–11' },
  ]);
});

test('empty mapped parameters are shown as missing rather than hidden', () => {
  const rows = historicalResultEntries({
    format: 'legacy-historical-v2',
    parameters: { Hb: '12.1', WBC: '' },
  });
  assert.deepEqual(rows, [
    { label: 'Hb', value: '12.1' },
    { label: 'WBC', value: 'غير متوفر في المصدر' },
  ]);
});

test('missing vertical parameters are recovered from the historical visit manifest', () => {
  const rows = historicalResultEntries({
    format: 'legacy-historical-v2',
    parameters: { Hb: { value: '12.1', unit: 'g/dL' } },
    missing_parameters: ['WBC'],
  });
  assert.deepEqual(rows, [
    { label: 'Hb', value: '12.1 g/dL' },
    { label: 'WBC', value: 'غير متوفر في المصدر' },
  ]);
});


test('historical report rows preserve structured parameter values, units, and ranges', () => {
  const rows = historicalResultReportRows({
    format: 'legacy-historical-v2',
    parameters: {
      Hb: { value: '12.1', unit: 'g/dL', reference_range: '12–16' },
      WBC: { value: '6.2', units: '10^9/L', range: '4–11' },
      Platelets: '',
    },
  });
  assert.deepEqual(rows, [
    { parameter: 'Hb', result: '12.1', unit: 'g/dL', referenceRange: '12–16' },
    { parameter: 'WBC', result: '6.2', unit: '10^9/L', referenceRange: '4–11' },
    { parameter: 'Platelets', result: 'غير متوفر في المصدر', unit: '', referenceRange: '' },
  ]);
});

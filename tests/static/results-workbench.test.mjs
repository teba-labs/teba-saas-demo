import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../..');
const page = fs.readFileSync(path.join(root, 'app/results-workbench.html'), 'utf8');
const script = fs.readFileSync(path.join(root, 'assets/js/results-workbench.js'), 'utf8');
const repository = fs.readFileSync(path.join(root, 'modules/results/repository.js'), 'utf8');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('results workbench is a separate authenticated page and imports tenant-scoped repositories', () => {
  assert.match(page, /lang="ar" dir="rtl"/);
  assert.doesNotMatch(script, /signInWithEmail/);
  assert.ok(script.includes('login.html?next=results-workbench.html'));
  const loginPage=read('app/login.html'); const loginScript=read('assets/js/login.js');
  assert.match(loginPage, /id="loginForm"/); assert.match(loginScript, /signInWithEmail/); assert.ok(loginScript.includes('session?.user?.id && !session.offline'), 'cached offline identity must require password entry');
  assert.match(script, /loadMyTenantContext/);
  assert.match(script, /listBranchWorkPage\(\{ tenantId: state\.tenant\.id, branchId: state\.branch\.id, page: state\.workPage, pageSize: state\.workPageSize \}\)/);
  assert.match(script, /listResultsForVisitTests\(/);
  assert.match(repository, /\.in\('visit_test_id', chunk\)/);
  assert.match(page, /id="workPager"/);
  assert.match(script, /prevWorkPage/);
  assert.match(script, /nextWorkPage/);
});

test('workbench accepts saved results and retains audited correction and PDF publication', () => {
  assert.match(script, /saveDraftResults/);
  assert.doesNotMatch(script, /approveVisitWithAutoCompletion/);
  assert.doesNotMatch(script, /approve-visit/);
  assert.match(script, /حفظ النتائج/);
  assert.match(script, /correctVisitResultWithFlag/);
  assert.match(script, /publishReportVersion/);
  assert.match(script, /صحح نتيجة واحدة في كل مرة/);
});

test('result repository supports numeric and non-numeric catalog parameter types', () => {
  assert.match(repository, /prepareResultInput/);
  assert.match(repository, /save_draft_results_idempotent/);
  const inputModes = read('modules/results/input-mode.js');
  for (const mode of ['numeric_integer','numeric_decimal','numeric_comparator','text','positive_negative','boolean','single_choice','multi_choice','graded_multi_choice']) {
    assert.ok(inputModes.includes(mode), 'missing result input mode '+mode);
  }
  assert.match(script, /renderResultControl/);
  assert.match(script, /evaluateDisplayRules/);
  assert.match(script, /data-display-rules/);
  assert.match(script, /multi-choice-editor/);
});

test('save and correction actions resolve the containing test card, not the action button itself', () => {
  assert.equal(script.split("button.closest('.parameter[data-test-id]')").length - 1, 1);
  assert.doesNotMatch(script, /button\.closest\('\[data-test-id\]'\)/);
  assert.match(script, /const inputs = \[\.\.\.section\.querySelectorAll\('\[data-param-code\]'\)\]/);
});

test('operator can save, preview, print and publish results without visit-wide approval', () => {
  assert.doesNotMatch(script, /async function approve\(button\)/);
  assert.match(script, /state\.work\.filter\(item => item\.visit_id === visitId/);
  assert.match(script, /await saveDraftResults\(/);
  assert.match(script, /await completeVisitTestAtomic\(/);
  assert.doesNotMatch(script, /approveVisitWithAutoCompletion/);
  assert.match(script, /partialReport/);
  assert.match(script, /SAVED RESULTS REPORT/);
  assert.doesNotMatch(script, /PARTIAL REPORT/);
  assert.match(repository, /complete_visit_test_atomic/);
  assert.match(repository, /approve_visit_with_auto_completion/);
});

test('results workbench keeps scoped quick filters and a clear page-local count boundary', () => {
  assert.match(page, /id="workSearch"/);
  assert.match(page, /id="workStatusFilter"/);
  assert.ok(script.includes('إجمالي الصفحة'));
  assert.ok(script.includes('function applyWorkFilters()'));
  assert.match(script, /resultsIdentity/);
  assert.match(page, /id="planBadge"/);
  assert.ok(script.includes('subscription_plans(plan_code,plan_name)'));
  assert.ok(script.includes("state.tenant.status==='trial'"));
  assert.ok(script.includes("?'Free':("));
  assert.ok(script.includes('state.sessionOffline = Boolean(session.offline)'));
  assert.ok(script.includes("item.worklistStatus=item.status==='completed'"));
  assert.ok(script.includes("resultsByTest.get(item.id)?.length?'in_progress':'pending'"));
  assert.ok(script.includes('function workStatusLabel(status)'));
  assert.ok(script.includes('statusClass'));
  assert.ok(read('assets/css/results-workbench.css').includes('.pill.status-progress'));
  const launcher=read('app/index.html'); const launcherScript=read('assets/js/app-home.js');
  assert.doesNotMatch(launcher, /id="loginForm"/); assert.doesNotMatch(launcher, /id="loginPanel"/);
  assert.ok(launcherScript.includes('login.html?next=index.html'));
  assert.doesNotMatch(launcherScript, /signInWithEmail/);
  assert.doesNotMatch(launcherScript, /loginPanel/);
  assert.ok(script.includes("item.worklistStatus=item.status==='completed'?'completed'"));
  assert.ok(script.includes("resultsByTest.get(item.id)?.length?'in_progress':'pending'"));
});

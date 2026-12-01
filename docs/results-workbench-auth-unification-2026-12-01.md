# Results workbench authentication and navigation — 2026-12-01

## Applied on main
- Added `app/login.html` and `assets/js/login.js` as the shared sign-in entry point.
- The results workbench no longer renders its own email/password form. An unauthenticated user is redirected to the shared login page and returned to the requested workbench after sign-in.
- The main launcher no longer contains a second login form; unauthenticated users are routed through the same login page. The login page does not auto-enter from a cached offline identity: the user must provide the locally verified password. The shared auth layer now holds offline authentication in the current tab session only, so directly opening the launcher or another app page cannot bypass that password gate.
- Preserved `signInWithEmail` / cached offline authentication from `core/auth/session.js`; the login screen reports online/offline state.
- The results workbench resolves tenant and branch membership from `loadMyTenantContext()`. Employee staff identity is auto-selected from the authenticated `auth_user_id` mapping when one active staff record exists for the selected branch; branch and tenant pickers are disabled when only one authorized choice exists.
- Added worklist text/status filters and status counters scoped explicitly to the currently loaded page (100 records), with the existing server pagination retained. The in-progress filter is derived from saved result rows for tests not yet completed. Test statuses have Arabic labels and distinct colors. No barcode or STAT/priority field exists in the inspected visit schema, so neither is fabricated.
- Advanced the service-worker shell cache to v117 and added the new login page and module to the required offline app shell.
- Added static contract coverage for the shared login route and page-scoped worklist filters.

## Supabase verification
- Target project `hgqwpykeazuzceeiumjg` was `ACTIVE_HEALTHY`.
- Existing `staff_directory.auth_user_id` mapping and database triggers already enforce authenticated employee staff identity on `visits`, `visit_tests`, `test_results`, `report_versions`, and `audit_logs`.
- Existing audit columns include actor user/staff IDs, tenant/branch, old/new data and timestamp.
- Existing RLS policies are branch-scoped for staff directory, visits, visit tests, test results and report versions; audit log reads are owner-scoped. No database migration was needed or applied.

## Deliberate boundaries
- Search and counters are page-local, not presented as whole-branch totals. Server-side pagination remains intact.
- Barcode search is not fabricated because no confirmed barcode field exists in the inspected schema. The owner-only badge reads the actual `subscriptions` → `subscription_plans.plan_name` record and `tenants.status`: it shows Demo for a trial tenant/subscription, Free only for an explicit free plan code, and otherwise the recorded plan name. It does not infer Free when no plan row exists.
- Existing report publication remains flexible; no doctor-approval gate was added.
- No production data, RLS policies, schema, Offline outbox, cached identity, result save/publish logic, or historical archive records were changed.

## Verification
GitHub Actions runs are triggered by each push to main. This document records implementation scope; final CI status is read from the run for the final commit.

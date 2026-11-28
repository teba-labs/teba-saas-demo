-- Cover single-column foreign keys used by tenant/branch cleanup and archive batch lookups.
-- Composite tenant/branch indexes do not cover branch_id-only FK checks.
create index if not exists historical_visits_branch_id_idx
  on public.historical_visits (branch_id);

create index if not exists historical_visits_import_batch_id_idx
  on public.historical_visits (import_batch_id);

create index if not exists historical_visit_tests_branch_id_idx
  on public.historical_visit_tests (branch_id);

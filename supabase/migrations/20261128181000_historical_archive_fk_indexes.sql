-- Enforce that each archive row's branch belongs to the same tenant.
-- The existing composite tenant/branch indexes cover these composite foreign keys.
alter table public.historical_visits
  drop constraint if exists historical_visits_branch_id_fkey;
alter table public.historical_visits
  drop constraint if exists historical_visits_tenant_branch_fk;
alter table public.historical_visits
  add constraint historical_visits_tenant_branch_fk
  foreign key (tenant_id, branch_id)
  references public.branches (tenant_id, id)
  on delete cascade;

alter table public.historical_visit_tests
  drop constraint if exists historical_visit_tests_branch_id_fkey;
alter table public.historical_visit_tests
  drop constraint if exists historical_visit_tests_tenant_branch_fk;
alter table public.historical_visit_tests
  add constraint historical_visit_tests_tenant_branch_fk
  foreign key (tenant_id, branch_id)
  references public.branches (tenant_id, id)
  on delete cascade;

-- The batch FK is single-column, so it needs its own leading index.
create index if not exists historical_visits_import_batch_id_idx
  on public.historical_visits (import_batch_id);

-- Preserve every test requested in a historical visit, including tests with no result.
create table if not exists public.historical_visit_tests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  historical_visit_id uuid not null,
  test_code text not null,
  test_name_snapshot text not null,
  source_test_key text not null,
  result_status text not null default 'uncertain'
    check (result_status in ('complete','partial','missing','uncertain')),
  parameters_count integer not null default 0 check (parameters_count >= 0),
  results_count integer not null default 0 check (results_count >= 0 and results_count <= parameters_count),
  created_at timestamptz not null default now(),
  constraint historical_visit_tests_visit_scope_fk
    foreign key (tenant_id, branch_id, historical_visit_id)
    references public.historical_visits(tenant_id, branch_id, id) on delete cascade,
  constraint historical_visit_tests_scope_id_unique unique (tenant_id, branch_id, id),
  constraint historical_visit_tests_source_unique unique (tenant_id, branch_id, historical_visit_id, source_test_key)
);

create index if not exists historical_visit_tests_visit_idx
  on public.historical_visit_tests (tenant_id, branch_id, historical_visit_id);
create index if not exists historical_visit_tests_code_idx
  on public.historical_visit_tests (tenant_id, branch_id, test_code);

alter table public.historical_results
  add column if not exists historical_visit_test_id uuid null;

alter table public.historical_results
  drop constraint if exists historical_results_visit_test_scope_fk;
alter table public.historical_results
  add constraint historical_results_visit_test_scope_fk
  foreign key (tenant_id, branch_id, historical_visit_test_id)
  references public.historical_visit_tests(tenant_id, branch_id, id);

create index if not exists historical_results_visit_test_idx
  on public.historical_results (tenant_id, branch_id, historical_visit_test_id);

alter table public.historical_visit_tests enable row level security;
alter table public.historical_visit_tests force row level security;

drop policy if exists tsl_historical_visit_tests_read_branch on public.historical_visit_tests;
create policy tsl_historical_visit_tests_read_branch on public.historical_visit_tests
  for select to authenticated
  using (private.can_access_branch(tenant_id, branch_id));

drop policy if exists tsl_historical_visit_tests_insert_owner on public.historical_visit_tests;
create policy tsl_historical_visit_tests_insert_owner on public.historical_visit_tests
  for insert to authenticated
  with check (private.is_tenant_owner(tenant_id) and private.can_access_branch(tenant_id, branch_id));

drop policy if exists tsl_historical_visit_tests_update_owner on public.historical_visit_tests;
create policy tsl_historical_visit_tests_update_owner on public.historical_visit_tests
  for update to authenticated
  using (private.is_tenant_owner(tenant_id) and private.can_access_branch(tenant_id, branch_id))
  with check (private.is_tenant_owner(tenant_id) and private.can_access_branch(tenant_id, branch_id));

drop policy if exists tsl_historical_visit_tests_delete_owner on public.historical_visit_tests;
create policy tsl_historical_visit_tests_delete_owner on public.historical_visit_tests
  for delete to authenticated
  using (private.is_tenant_owner(tenant_id) and private.can_access_branch(tenant_id, branch_id));

grant select, insert, update, delete on public.historical_visit_tests to authenticated;

-- Backfill only tests evidenced by existing result rows; mark their completeness uncertain.
insert into public.historical_visit_tests (
  tenant_id, branch_id, historical_visit_id, test_code, test_name_snapshot,
  source_test_key, result_status, parameters_count, results_count
)
select r.tenant_id, r.branch_id, r.historical_visit_id, r.test_code, r.test_name_snapshot,
       md5(r.historical_visit_id::text || '|' || r.test_code),
       'uncertain', 1, 1
from public.historical_results r
where r.historical_visit_id is not null
group by r.tenant_id, r.branch_id, r.historical_visit_id, r.test_code, r.test_name_snapshot
on conflict (tenant_id, branch_id, historical_visit_id, source_test_key) do nothing;

update public.historical_results r
set historical_visit_test_id = t.id
from public.historical_visit_tests t
where t.tenant_id = r.tenant_id and t.branch_id = r.branch_id
  and t.historical_visit_id = r.historical_visit_id
  and t.test_code = r.test_code
  and r.historical_visit_test_id is null;

-- Normalize historical result rows into explicit, non-operational historical visits.
create table if not exists public.historical_visits (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  patient_id uuid null,
  patient_name_snapshot text not null,
  visit_date date not null,
  import_batch_id uuid null references public.historical_import_batches(id) on delete set null,
  source_visit_key text not null,
  completeness_status text not null default 'uncertain'
    check (completeness_status in ('complete','partial','incomplete','uncertain')),
  tests_count integer not null default 0 check (tests_count >= 0),
  results_count integer not null default 0 check (results_count >= 0 and results_count <= tests_count),
  created_by uuid null,
  created_at timestamptz not null default now(),
  constraint historical_visits_patient_scope_fk
    foreign key (tenant_id, branch_id, patient_id)
    references public.patients(tenant_id, branch_id, id),
  constraint historical_visits_tenant_branch_id_unique unique (tenant_id, branch_id, id),
  constraint historical_visits_source_key_unique unique (tenant_id, branch_id, source_visit_key)
);

create index if not exists historical_visits_patient_date_idx
  on public.historical_visits (tenant_id, branch_id, patient_id, visit_date desc);
create index if not exists historical_visits_batch_idx
  on public.historical_visits (tenant_id, branch_id, import_batch_id);

alter table public.historical_results
  add column if not exists historical_visit_id uuid null;

alter table public.historical_results
  drop constraint if exists historical_results_visit_scope_fk;
alter table public.historical_results
  add constraint historical_results_visit_scope_fk
  foreign key (tenant_id, branch_id, historical_visit_id)
  references public.historical_visits(tenant_id, branch_id, id);

create index if not exists historical_results_visit_idx
  on public.historical_results (tenant_id, branch_id, historical_visit_id);

alter table public.historical_visits enable row level security;
alter table public.historical_visits force row level security;

drop policy if exists tsl_historical_visits_read_branch on public.historical_visits;
create policy tsl_historical_visits_read_branch on public.historical_visits
  for select to authenticated
  using (private.can_access_branch(tenant_id, branch_id));

drop policy if exists tsl_historical_visits_insert_owner on public.historical_visits;
create policy tsl_historical_visits_insert_owner on public.historical_visits
  for insert to authenticated
  with check (private.is_tenant_owner(tenant_id) and private.can_access_branch(tenant_id, branch_id));

drop policy if exists tsl_historical_visits_update_owner on public.historical_visits;
create policy tsl_historical_visits_update_owner on public.historical_visits
  for update to authenticated
  using (private.is_tenant_owner(tenant_id) and private.can_access_branch(tenant_id, branch_id))
  with check (private.is_tenant_owner(tenant_id) and private.can_access_branch(tenant_id, branch_id));

drop policy if exists tsl_historical_visits_delete_owner on public.historical_visits;
create policy tsl_historical_visits_delete_owner on public.historical_visits
  for delete to authenticated
  using (private.is_tenant_owner(tenant_id) and private.can_access_branch(tenant_id, branch_id));

grant select, insert, update, delete on public.historical_visits to authenticated;

-- Existing rows cannot be proven complete, so backfill them as uncertain rather than guessing.
insert into public.historical_visits (
  tenant_id, branch_id, patient_id, patient_name_snapshot, visit_date, import_batch_id,
  source_visit_key, completeness_status, tests_count, results_count
)
select
  r.tenant_id, r.branch_id, r.patient_id, r.patient_name_snapshot, r.result_date, r.import_batch_id,
  md5(r.tenant_id::text || '|' || r.branch_id::text || '|' ||
      coalesce(r.patient_id::text, lower(trim(r.patient_name_snapshot))) || '|' ||
      r.result_date::text || '|' || coalesce(r.import_batch_id::text, 'legacy')),
  'uncertain', count(*)::integer, count(*)::integer
from public.historical_results r
group by r.tenant_id, r.branch_id, r.patient_id, r.patient_name_snapshot, r.result_date, r.import_batch_id
on conflict (tenant_id, branch_id, source_visit_key) do nothing;

update public.historical_results r
set historical_visit_id = v.id
from public.historical_visits v
where v.tenant_id = r.tenant_id
  and v.branch_id = r.branch_id
  and v.patient_name_snapshot = r.patient_name_snapshot
  and v.visit_date = r.result_date
  and v.import_batch_id is not distinct from r.import_batch_id
  and v.patient_id is not distinct from r.patient_id
  and r.historical_visit_id is null;

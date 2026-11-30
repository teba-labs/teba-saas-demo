-- Patient honorifics and a branch-scoped, offline-friendly doctor suggestion directory.
alter table public.patients
  add column if not exists title text;

create table if not exists public.doctor_directory (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  display_name text not null check (length(btrim(display_name)) between 2 and 160),
  title text not null default '',
  normalized_name text not null,
  normalized_title text not null default '',
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint doctor_directory_tenant_branch_name_key
    unique (tenant_id, branch_id, normalized_name, normalized_title)
);

create index if not exists doctor_directory_branch_active_name_idx
  on public.doctor_directory (tenant_id, branch_id, is_active, normalized_name);

alter table public.doctor_directory enable row level security;

drop policy if exists tsl_doctor_directory_branch_select on public.doctor_directory;
create policy tsl_doctor_directory_branch_select
  on public.doctor_directory for select to authenticated
  using (private.can_access_branch(tenant_id, branch_id));

drop policy if exists tsl_doctor_directory_branch_insert on public.doctor_directory;
create policy tsl_doctor_directory_branch_insert
  on public.doctor_directory for insert to authenticated
  with check (private.can_access_branch(tenant_id, branch_id));

drop policy if exists tsl_doctor_directory_branch_update on public.doctor_directory;
create policy tsl_doctor_directory_branch_update
  on public.doctor_directory for update to authenticated
  using (private.can_access_branch(tenant_id, branch_id))
  with check (private.can_access_branch(tenant_id, branch_id));

grant select, insert, update on public.doctor_directory to authenticated;
notify pgrst, 'reload schema';

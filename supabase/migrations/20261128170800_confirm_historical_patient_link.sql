-- Allow branch staff to explicitly confirm and link selected unlinked historical rows to a newly registered patient.
create or replace function public.confirm_historical_patient_link(
  p_tenant_id uuid,
  p_branch_id uuid,
  p_patient_id uuid,
  p_historical_result_ids uuid[]
) returns integer
language plpgsql
security definer
set search_path = public, private, pg_temp
as $$
declare
  v_updated integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;
  if p_historical_result_ids is null or cardinality(p_historical_result_ids) = 0
     or cardinality(p_historical_result_ids) > 200 then
    raise exception 'Select between 1 and 200 historical rows';
  end if;
  if not private.can_access_branch(p_tenant_id, p_branch_id) then
    raise exception 'Branch access denied';
  end if;
  if not exists (
    select 1 from public.patients p
    where p.id = p_patient_id and p.tenant_id = p_tenant_id and p.branch_id = p_branch_id
  ) then
    raise exception 'Patient does not belong to the selected tenant and branch';
  end if;

  update public.historical_results
  set patient_id = p_patient_id
  where tenant_id = p_tenant_id
    and branch_id = p_branch_id
    and id = any(p_historical_result_ids)
    and patient_id is null;

  get diagnostics v_updated = row_count;
  return v_updated;
end;
$$;

revoke all on function public.confirm_historical_patient_link(uuid,uuid,uuid,uuid[]) from public, anon;
grant execute on function public.confirm_historical_patient_link(uuid,uuid,uuid,uuid[]) to authenticated;

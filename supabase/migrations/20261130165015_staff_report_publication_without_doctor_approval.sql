-- Allow staff to release a final report after every active test is completed.
-- This is an operational release by the named staff member, not a fabricated doctor approval.
do $migration$
declare
  v_definition text;
  v_old_gate text := $old$
  elsif v_visit.status <> 'approved' then
    raise exception 'Visit must be approved before publication';
  end if;
$old$;
  v_new_gate text := $new$
  elsif v_visit.status not in ('open','approved') then
    raise exception 'Visit is not eligible for publication';
  end if;
$new$;
  v_old_tests text := $oldtests$
  if exists (
    select 1 from public.visit_tests vt
     where vt.tenant_id=p_tenant_id and vt.branch_id=p_branch_id
       and vt.visit_id=p_visit_id and vt.status not in ('completed','cancelled')
  ) then
    raise exception 'All visit tests must be completed before report publication';
  end if;
$oldtests$;
  v_new_tests text := $newtests$
  if not exists (
    select 1 from public.visit_tests vt
     where vt.tenant_id=p_tenant_id and vt.branch_id=p_branch_id
       and vt.visit_id=p_visit_id and vt.status='completed'
  ) then
    raise exception 'At least one test must be completed before report publication';
  end if;

  if exists (
    select 1 from public.visit_tests vt
     where vt.tenant_id=p_tenant_id and vt.branch_id=p_branch_id
       and vt.visit_id=p_visit_id and vt.status not in ('completed','cancelled')
  ) then
    raise exception 'All visit tests must be completed before report publication';
  end if;
$newtests$;
begin
  select pg_get_functiondef(p.oid) into v_definition
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='public' and p.proname='publish_report_version'
     and pg_get_function_identity_arguments(p.oid) =
       'p_tenant_id uuid, p_branch_id uuid, p_visit_id uuid, p_storage_path text, p_change_reason text, p_staff_id uuid';
  if v_definition is null then raise exception 'publish_report_version function was not found'; end if;
  if position(v_old_gate in v_definition)=0 then raise exception 'Expected approval gate was not found'; end if;
  v_definition := replace(v_definition,v_old_gate,v_new_gate);
  if position(v_old_tests in v_definition)=0 then raise exception 'Expected completed-tests guard was not found'; end if;
  v_definition := replace(v_definition,v_old_tests,v_new_tests);
  v_definition := replace(v_definition,
    '''published_by_staff_id'',p_staff_id,',
    '''published_by_staff_id'',p_staff_id,''publication_mode'',''staff_release_after_completion'',');
  execute v_definition;
end
$migration$;

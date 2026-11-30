-- Keep the publication trigger aligned with staff release after all required tests are complete.
-- The previous trigger still required an explicit doctor approval even after the publication RPC
-- was updated to allow an open visit with completed results.
do $migration$
declare
  v_definition text;
  v_old_gate text := $old$elsif v_visit_status <> 'approved' then$old$;
  v_new_gate text := $new$elsif v_visit_status not in ('open','approved') then$new$;
begin
  select pg_get_functiondef(p.oid)
    into v_definition
    from pg_proc p
    join pg_namespace n on n.oid=p.pronamespace
   where n.nspname='private'
     and p.proname='validate_report_version_publication'
     and p.prokind='f';

  if v_definition is null then
    raise exception 'Report publication validation trigger function was not found';
  end if;

  if position(v_old_gate in v_definition) > 0 then
    v_definition := replace(v_definition, v_old_gate, v_new_gate);
    execute v_definition;
  elsif position(v_new_gate in v_definition) = 0 then
    raise exception 'Unexpected report publication status guard; refusing unsafe replacement';
  end if;
end
$migration$;

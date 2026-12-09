-- Retain legacy RPC definitions and data for history, but prevent client access to the retired destructive workflow.
do $compat$
declare signature text;
begin
 foreach signature in array array['public.get_site_purge_preview(uuid)','public.prepare_site_purge(uuid,jsonb)','public.purge_site_with_history(uuid,text,jsonb)'] loop
  if to_regprocedure(signature) is not null then
   execute format('revoke execute on function %s from public,anon,authenticated,service_role',to_regprocedure(signature));
  end if;
 end loop;
end $compat$;
notify pgrst,'reload schema';

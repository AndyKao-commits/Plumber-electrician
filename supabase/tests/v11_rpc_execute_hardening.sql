-- ACL regression: actual effective privileges, including inherited PUBLIC grants.
do $test$
begin
  if has_function_privilege('anon','public.create_line_bind_code()','EXECUTE') then raise exception 'anon grant remains: create_line_bind_code()'; end if;
  if not has_function_privilege('service_role','public.create_line_bind_code()','EXECUTE') then raise exception 'service grant lost: create_line_bind_code()'; end if;
  if has_function_privilege('anon','public.create_notices_for_roles(text[],text,text,text,text,boolean,boolean)','EXECUTE') then raise exception 'anon grant remains: create_notices_for_roles(text[],text,text,text,text,boolean,boolean)'; end if;
  if not has_function_privilege('service_role','public.create_notices_for_roles(text[],text,text,text,text,boolean,boolean)','EXECUTE') then raise exception 'service grant lost: create_notices_for_roles(text[],text,text,text,text,boolean,boolean)'; end if;
  if has_function_privilege('anon','public.create_org_notices(uuid[],text,text,text,text,boolean)','EXECUTE') then raise exception 'anon grant remains: create_org_notices(uuid[],text,text,text,text,boolean)'; end if;
  if not has_function_privilege('service_role','public.create_org_notices(uuid[],text,text,text,text,boolean)','EXECUTE') then raise exception 'service grant lost: create_org_notices(uuid[],text,text,text,text,boolean)'; end if;
  if has_function_privilege('anon','public.list_approver_ids(boolean)','EXECUTE') then raise exception 'anon grant remains: list_approver_ids(boolean)'; end if;
  if not has_function_privilege('service_role','public.list_approver_ids(boolean)','EXECUTE') then raise exception 'service grant lost: list_approver_ids(boolean)'; end if;
  if has_function_privilege('anon','public.mark_password_changed()','EXECUTE') then raise exception 'anon grant remains: mark_password_changed()'; end if;
  if not has_function_privilege('service_role','public.mark_password_changed()','EXECUTE') then raise exception 'service grant lost: mark_password_changed()'; end if;
  if has_function_privilege('anon','public.guard_linked_receipt_payment()','EXECUTE') then raise exception 'anon grant remains: guard_linked_receipt_payment()'; end if;
  if not has_function_privilege('service_role','public.guard_linked_receipt_payment()','EXECUTE') then raise exception 'service grant lost: guard_linked_receipt_payment()'; end if;
  if has_function_privilege('anon','public.guard_site_details_edit()','EXECUTE') then raise exception 'anon grant remains: guard_site_details_edit()'; end if;
  if not has_function_privilege('service_role','public.guard_site_details_edit()','EXECUTE') then raise exception 'service grant lost: guard_site_details_edit()'; end if;
  if has_function_privilege('anon','public.protect_profile_privileged_columns()','EXECUTE') then raise exception 'anon grant remains: protect_profile_privileged_columns()'; end if;
  if not has_function_privilege('service_role','public.protect_profile_privileged_columns()','EXECUTE') then raise exception 'service grant lost: protect_profile_privileged_columns()'; end if;
  if has_function_privilege('anon','public.recalc_quotation_amounts_from_items(uuid)','EXECUTE') then raise exception 'anon grant remains: recalc_quotation_amounts_from_items(uuid)'; end if;
  if not has_function_privilege('service_role','public.recalc_quotation_amounts_from_items(uuid)','EXECUTE') then raise exception 'service grant lost: recalc_quotation_amounts_from_items(uuid)'; end if;
  if has_function_privilege('anon','public.set_org_id_from_profile()','EXECUTE') then raise exception 'anon grant remains: set_org_id_from_profile()'; end if;
  if not has_function_privilege('service_role','public.set_org_id_from_profile()','EXECUTE') then raise exception 'service grant lost: set_org_id_from_profile()'; end if;
  if has_function_privilege('anon','public.trg_recalc_quotation_amounts()','EXECUTE') then raise exception 'anon grant remains: trg_recalc_quotation_amounts()'; end if;
  if not has_function_privilege('service_role','public.trg_recalc_quotation_amounts()','EXECUTE') then raise exception 'service grant lost: trg_recalc_quotation_amounts()'; end if;
  if not has_function_privilege('authenticated','public.create_line_bind_code()','EXECUTE') then raise exception 'authenticated grant lost: create_line_bind_code()'; end if;
  if not has_function_privilege('authenticated','public.create_notices_for_roles(text[],text,text,text,text,boolean,boolean)','EXECUTE') then raise exception 'authenticated grant lost: create_notices_for_roles(text[],text,text,text,text,boolean,boolean)'; end if;
  if not has_function_privilege('authenticated','public.create_org_notices(uuid[],text,text,text,text,boolean)','EXECUTE') then raise exception 'authenticated grant lost: create_org_notices(uuid[],text,text,text,text,boolean)'; end if;
  if not has_function_privilege('authenticated','public.list_approver_ids(boolean)','EXECUTE') then raise exception 'authenticated grant lost: list_approver_ids(boolean)'; end if;
  if not has_function_privilege('authenticated','public.mark_password_changed()','EXECUTE') then raise exception 'authenticated grant lost: mark_password_changed()'; end if;
  if has_function_privilege('authenticated','public.guard_linked_receipt_payment()','EXECUTE') then raise exception 'internal grant remains: guard_linked_receipt_payment()'; end if;
  if has_function_privilege('authenticated','public.guard_site_details_edit()','EXECUTE') then raise exception 'internal grant remains: guard_site_details_edit()'; end if;
  if has_function_privilege('authenticated','public.protect_profile_privileged_columns()','EXECUTE') then raise exception 'internal grant remains: protect_profile_privileged_columns()'; end if;
  if has_function_privilege('authenticated','public.recalc_quotation_amounts_from_items(uuid)','EXECUTE') then raise exception 'internal grant remains: recalc_quotation_amounts_from_items(uuid)'; end if;
  if has_function_privilege('authenticated','public.set_org_id_from_profile()','EXECUTE') then raise exception 'internal grant remains: set_org_id_from_profile()'; end if;
  if has_function_privilege('authenticated','public.trg_recalc_quotation_amounts()','EXECUTE') then raise exception 'internal grant remains: trg_recalc_quotation_amounts()'; end if;
  if (select count(*) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('protect_frozen_quotation','touch_quotation_updated_at') and 'search_path=pg_catalog, public, pg_temp'=any(p.proconfig)) <> 2 then raise exception 'search path not fixed'; end if;
end $test$;

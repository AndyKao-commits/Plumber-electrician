begin;
-- Preserve service-role and owner grants; remove external execution only.
revoke execute on function public.create_line_bind_code() from public, anon;
revoke execute on function public.create_notices_for_roles(text[],text,text,text,text,boolean,boolean) from public, anon;
revoke execute on function public.create_org_notices(uuid[],text,text,text,text,boolean) from public, anon;
revoke execute on function public.list_approver_ids(boolean) from public, anon;
revoke execute on function public.mark_password_changed() from public, anon;
revoke execute on function public.guard_linked_receipt_payment() from public, anon, authenticated;
revoke execute on function public.guard_site_details_edit() from public, anon, authenticated;
revoke execute on function public.protect_profile_privileged_columns() from public, anon, authenticated;
revoke execute on function public.recalc_quotation_amounts_from_items(uuid) from public, anon, authenticated;
revoke execute on function public.set_org_id_from_profile() from public, anon, authenticated;
revoke execute on function public.trg_recalc_quotation_amounts() from public, anon, authenticated;
alter function public.protect_frozen_quotation() set search_path = pg_catalog, public, pg_temp;
alter function public.touch_quotation_updated_at() set search_path = pg_catalog, public, pg_temp;
commit;

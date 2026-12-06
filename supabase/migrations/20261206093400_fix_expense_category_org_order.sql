CREATE OR REPLACE FUNCTION public.expense_reports_sync_category()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare
  v_category_name text;
  v_org uuid := coalesce(new.organization_id, public.current_user_org_id());
begin
  if v_org is null then raise exception '找不到所屬組織'; end if;
  if auth.uid() is not null and v_org is distinct from public.current_user_org_id() then raise exception '不得存取其他組織資料'; end if;
  new.organization_id := v_org;
  if new.expense_category_id is not null then
    select c.name
      into v_category_name
    from public.expense_categories c
    where c.id = new.expense_category_id
      and c.organization_id = v_org;

    if v_category_name is null then
      raise exception '支出分類不屬於目前組織';
    end if;

    new.item := v_category_name;
  elsif nullif(trim(new.item), '') is not null then
    select c.id, c.name
      into new.expense_category_id, v_category_name
    from public.expense_categories c
    where c.organization_id = v_org
      and lower(trim(c.name)) = lower(trim(new.item))
    limit 1;

    if v_category_name is not null then
      new.item := v_category_name;
    end if;
  end if;

  return new;
end;
$function$;

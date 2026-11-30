create or replace function public.expense_reports_sync_category()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_category_name text;
begin
  if new.expense_category_id is not null then
    select c.name into v_category_name
    from public.expense_categories c
    where c.id = new.expense_category_id
      and c.organization_id = new.organization_id;

    if v_category_name is null then
      raise exception '支出分類不屬於目前組織';
    end if;

    new.item := v_category_name;
  elsif nullif(trim(new.item), '') is not null then
    select c.id, c.name into new.expense_category_id, v_category_name
    from public.expense_categories c
    where c.organization_id = new.organization_id
      and lower(trim(c.name)) = lower(trim(new.item))
    limit 1;

    if v_category_name is not null then
      new.item := v_category_name;
    end if;
  end if;
  return new;
end;
$$;

alter table public.employee_advances alter column site_name drop not null;

update public.employee_advances
set site_name = null
where site_id is null and site_name = '雜項（無工地）';

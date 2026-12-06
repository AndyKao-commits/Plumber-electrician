-- Legacy/manual corrections keep a nullable operation key.
alter table public.attendance_corrections add column if not exists client_operation_id uuid;
create unique index if not exists attendance_corrections_operation_unique
on public.attendance_corrections(organization_id,user_id,client_operation_id);

-- Preserve operation identity after insertion, including approval updates.
create or replace function public.guard_attendance_correction_operation()
returns trigger language plpgsql set search_path=public,pg_temp as $guard$
begin
 if new.client_operation_id is distinct from old.client_operation_id
 or new.organization_id is distinct from old.organization_id
 or new.user_id is distinct from old.user_id then
  raise exception '補打卡申請識別不可修改';
 end if;
 return new;
end $guard$;
revoke all on function public.guard_attendance_correction_operation() from public,anon,authenticated;
create trigger trg_guard_attendance_correction_operation before update on public.attendance_corrections
for each row execute function public.guard_attendance_correction_operation();

-- Enforce own pending submissions even if another permissive policy exists.
create policy attendance_corrections_pending_insert_guard on public.attendance_corrections
as restrictive for insert to authenticated with check (
 organization_id=public.current_user_org_id() and user_id=auth.uid() and status='pending'
 and (attendance_id is null or exists(select 1 from public.attendance a where a.id=attendance_id and a.user_id=auth.uid() and a.organization_id=public.current_user_org_id()))
 and (proposed_site_id is null or exists(select 1 from public.sites s where s.id=proposed_site_id and s.organization_id=public.current_user_org_id()))
);
notify pgrst,'reload schema';

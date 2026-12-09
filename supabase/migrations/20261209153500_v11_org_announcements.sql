-- One current announcement per organization. Each publish creates a new ID.
create table public.org_announcements (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.organizations(id),
 title text not null check (char_length(btrim(title)) between 1 and 100),
 body text not null check (char_length(btrim(body)) between 1 and 5000),
 published_at timestamptz not null default now(),
 published_by uuid not null references public.profiles(id),
 withdrawn_at timestamptz,
 unique (id,organization_id)
);
create unique index org_announcements_current on public.org_announcements(organization_id) where withdrawn_at is null;
create table public.org_announcement_dismissals (
 announcement_id uuid not null,
 organization_id uuid not null,
 user_id uuid not null references public.profiles(id) on delete cascade,
 dismissed_at timestamptz not null default now(),
 primary key(announcement_id,user_id),
 foreign key(announcement_id,organization_id) references public.org_announcements(id,organization_id)
);
alter table public.org_announcements enable row level security;
alter table public.org_announcement_dismissals enable row level security;
revoke all on public.org_announcements,public.org_announcement_dismissals from public,anon,authenticated;
grant select on public.org_announcements,public.org_announcement_dismissals to authenticated;
create policy announcement_read on public.org_announcements for select to authenticated
 using(organization_id=public.current_user_org_id() and (withdrawn_at is null or public.current_user_is_boss_like()));
create policy announcement_dismissal_read on public.org_announcement_dismissals for select to authenticated
 using(organization_id=public.current_user_org_id() and user_id=auth.uid());
create function public.publish_org_announcement(p_title text,p_body text,p_id uuid)
returns uuid language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $fn$
declare v_org uuid:=public.current_user_org_id(); v_existing public.org_announcements%rowtype;
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '無權發布公告' using errcode='42501'; end if;
 if p_id is null or p_title is null or p_body is null or char_length(btrim(p_title)) not between 1 and 100 or char_length(btrim(p_body)) not between 1 and 5000 then raise exception '公告標題或內容格式不符'; end if;
 perform pg_advisory_xact_lock(hashtextextended('org-announcement:'||v_org::text,0));
 select * into v_existing from public.org_announcements where id=p_id;
 if found then
   if v_existing.organization_id=v_org and v_existing.published_by=auth.uid() and v_existing.title=btrim(p_title) and v_existing.body=btrim(p_body) then return p_id; end if;
   raise exception '公告識別碼衝突';
 end if;
 update public.org_announcements set withdrawn_at=now() where organization_id=v_org and withdrawn_at is null;
 insert into public.org_announcements(id,organization_id,title,body,published_by) values(p_id,v_org,btrim(p_title),btrim(p_body),auth.uid());
 return p_id;
end $fn$;
create function public.withdraw_org_announcement(p_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $fn$
declare v_org uuid:=public.current_user_org_id();
begin
 if auth.uid() is null or v_org is null or not coalesce(public.current_user_is_boss_like(),false) then raise exception '無權撤下公告' using errcode='42501'; end if;
 perform pg_advisory_xact_lock(hashtextextended('org-announcement:'||v_org::text,0));
 update public.org_announcements set withdrawn_at=now() where id=p_id and organization_id=v_org and withdrawn_at is null;
 if not found then raise exception '公告已撤下或不存在'; end if;
end $fn$;
create function public.dismiss_org_announcement(p_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public,pg_temp as $fn$
declare v_org uuid:=public.current_user_org_id();
begin
 if auth.uid() is null or v_org is null then raise exception '無權設定公告偏好' using errcode='42501'; end if;
 if not exists(select 1 from public.org_announcements where id=p_id and organization_id=v_org and withdrawn_at is null) then raise exception '公告已更新或不存在'; end if;
 insert into public.org_announcement_dismissals(announcement_id,organization_id,user_id) values(p_id,v_org,auth.uid()) on conflict do nothing;
end $fn$;
revoke all on function public.publish_org_announcement(text,text,uuid),public.withdraw_org_announcement(uuid),public.dismiss_org_announcement(uuid) from public,anon,authenticated,service_role;
grant execute on function public.publish_org_announcement(text,text,uuid),public.withdraw_org_announcement(uuid),public.dismiss_org_announcement(uuid) to authenticated;
notify pgrst,'reload schema';

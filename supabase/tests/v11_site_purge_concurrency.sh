#!/usr/bin/env bash
set -euo pipefail
[[ "${GITHUB_ACTIONS:-}" == true && "${PGHOST:-}" == 127.0.0.1 && "${PGPORT:-}" == 5432 && "${PGDATABASE:-}" == postgres ]] || exit 1
unset PGSERVICE PGSERVICEFILE PGHOSTADDR DATABASE_URL
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
psql -X -v ON_ERROR_STOP=1 <<'SQL'
insert into public.organizations(id,name) values('a2260000-0000-4000-8000-000000000001','CI new purge concurrency');
insert into public.profiles(id,organization_id,name,role,access_template) values
 ('b2260000-0000-4000-8000-000000000001','a2260000-0000-4000-8000-000000000001','CI manager','boss','owner');
select set_config('request.jwt.claim.sub','b2260000-0000-4000-8000-000000000001',false);
insert into public.sites(id,organization_id,name) values
 ('c2260000-0000-4000-8000-000000000001',public.current_user_org_id(),'CI purge target');
insert into public.expense_reports(id,organization_id,site_id,site_name,item,amount,status,reported_by,reported_by_name) values
 ('d2260000-0000-4000-8000-000000000001',public.current_user_org_id(),'c2260000-0000-4000-8000-000000000001','CI purge target','CI expense',100,'pending_review',auth.uid(),'CI manager');
SQL
# Keep an in-flight finance writer alive while the purge tries NOWAIT.
PGAPPNAME=v11_purge_writer psql -X -v ON_ERROR_STOP=1 >"$tmp/writer" 2>&1 <<'SQL' &
begin;
select set_config('request.jwt.claim.sub','b2260000-0000-4000-8000-000000000001',true);
lock table public.expense_reports in row exclusive mode;
select pg_sleep(6);
commit;
SQL
writer=$!
ready=false
for i in $(seq 1 100); do
 if [[ $(psql -X -Atc "select count(*) from pg_stat_activity where application_name='v11_purge_writer' and wait_event='PgSleep'") == 1 ]]; then ready=true; break; fi
 sleep .05
done
[[ "$ready" == true ]] || { cat "$tmp/writer"; wait "$writer" || true; exit 1; }
# CI owner exercises the nonpublic helper; no API grant is added.
psql -X -v ON_ERROR_STOP=1 <<'SQL'
begin;
select set_config('request.jwt.claim.sub','b2260000-0000-4000-8000-000000000001',true);
do $race$
declare sid uuid:='c2260000-0000-4000-8000-000000000001'; p jsonb;
begin
 p:=public.get_site_purge_inventory(sid);
 begin
  perform private.purge_site_field_only_atomic(sid,'CI purge target',p);
  raise exception 'purge ignored concurrent writer';
 exception when lock_not_available then null; end;
 if not exists(select 1 from public.sites where id=sid)
 or not exists(select 1 from public.expense_reports where id='d2260000-0000-4000-8000-000000000001')
 or exists(select 1 from public.audit_logs where action='site.delete' and target_id=sid::text)
 then raise exception 'failed concurrent purge changed data'; end if;
end $race$;
commit;
SQL
wait "$writer" || { cat "$tmp/writer"; exit 1; }
psql -X -v ON_ERROR_STOP=1 <<'SQL'
update public.profiles set line_user_id='UCI-purge-concurrent' where id='b2260000-0000-4000-8000-000000000001';
set role service_role;
select public.claim_line_event_lease('UCI-purge-concurrent','a2260000-0000-4000-8000-000000000099');
SQL
psql -X -v ON_ERROR_STOP=1 <<'SQL'
begin;
select set_config('request.jwt.claim.sub','b2260000-0000-4000-8000-000000000001',true);
do $line_race$
declare sid uuid:='c2260000-0000-4000-8000-000000000001'; p jsonb;
begin
 p:=public.get_site_purge_inventory(sid);
 begin perform private.purge_site_field_only_atomic(sid,'CI purge target',p); raise exception 'committed LINE lease ignored';
 exception when lock_not_available then null; end;
 if not exists(select 1 from public.sites where id=sid) then raise exception 'LINE lease failed to preserve site'; end if;
end $line_race$;
commit;
SQL
psql -X -v ON_ERROR_STOP=1 <<'SQL'
set role service_role;
select public.release_line_event_lease('UCI-purge-concurrent','a2260000-0000-4000-8000-000000000099');
SQL
psql -X -v ON_ERROR_STOP=1 <<'SQL'
begin;
select set_config('request.jwt.claim.sub','b2260000-0000-4000-8000-000000000001',true);
do $race$
declare sid uuid:='c2260000-0000-4000-8000-000000000001'; p jsonb;
begin
 p:=public.get_site_purge_inventory(sid);
 if private.purge_site_field_only_atomic(sid,'CI purge target',p) is distinct from sid then raise exception 'explicit fresh purge failed'; end if;
 if exists(select 1 from public.sites where id=sid)
 or exists(select 1 from public.expense_reports where id='d2260000-0000-4000-8000-000000000001')
 or (select count(*) from public.audit_logs where action='site.delete' and target_id=sid::text)<>1
 then raise exception 'fresh purge inconsistent'; end if;
end $race$;
commit;
SQL

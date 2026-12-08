-- CI-only synthetic fixtures, rolled back in full.
begin;
insert into public.organizations(id,name) values
 ('a2180000-0000-4000-8000-000000000001','CI report A'),
 ('a2180000-0000-4000-8000-000000000002','CI report B');
insert into public.profiles(id,organization_id,name,role,access_template) values
 ('b2180000-0000-4000-8000-000000000001','a2180000-0000-4000-8000-000000000001','CI worker','employee','member'),
 ('b2180000-0000-4000-8000-000000000002','a2180000-0000-4000-8000-000000000002','CI outsider','employee','member');
insert into public.sites(id,organization_id,name) values
 ('c2180000-0000-4000-8000-000000000001','a2180000-0000-4000-8000-000000000001','CI site A'),
 ('c2180000-0000-4000-8000-000000000002','a2180000-0000-4000-8000-000000000001','CI site B'),
 ('c2180000-0000-4000-8000-000000000003','a2180000-0000-4000-8000-000000000002','CI outside');
insert into public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status) values
 ('d2180000-0000-4000-8000-000000000001','a2180000-0000-4000-8000-000000000001','b2180000-0000-4000-8000-000000000001',null,'a2180000-0000-4000-8000-000000000001/b2180000-0000-4000-8000-000000000001/photo-a.jpg','app','pending'),
 ('d2180000-0000-4000-8000-000000000002','a2180000-0000-4000-8000-000000000001','b2180000-0000-4000-8000-000000000001','c2180000-0000-4000-8000-000000000002','a2180000-0000-4000-8000-000000000001/b2180000-0000-4000-8000-000000000001/photo-b.jpg','app','pending'),
 ('d2180000-0000-4000-8000-000000000003','a2180000-0000-4000-8000-000000000002','b2180000-0000-4000-8000-000000000002',null,'a2180000-0000-4000-8000-000000000002/b2180000-0000-4000-8000-000000000002/photo-c.jpg','app','pending'),
 ('d2180000-0000-4000-8000-000000000004','a2180000-0000-4000-8000-000000000001','b2180000-0000-4000-8000-000000000001',null,'a2180000-0000-4000-8000-000000000001/b2180000-0000-4000-8000-000000000001/photo-d.jpg','app','pending');
insert into public.photo_uploads(id,organization_id,uploaded_by,site_id,storage_path,source,status) values
 ('d2180000-0000-4000-8000-000000000005','a2180000-0000-4000-8000-000000000001','b2180000-0000-4000-8000-000000000001','c2180000-0000-4000-8000-000000000001','a2180000-0000-4000-8000-000000000001/b2180000-0000-4000-8000-000000000001/photo-e.jpg','app','linked');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2180000-0000-4000-8000-000000000001',true);
insert into public.construction_reports(id,organization_id,site_id,author_id,body,photo_upload_id) values
 ('e2180000-0000-4000-8000-000000000001',public.current_user_org_id(),'c2180000-0000-4000-8000-000000000001',auth.uid(),'CI linked','d2180000-0000-4000-8000-000000000001');
do $test$
declare p uuid;
begin
 if not exists(select 1 from public.photo_uploads where id='d2180000-0000-4000-8000-000000000001' and status='linked' and site_id='c2180000-0000-4000-8000-000000000001') then raise exception 'photo association missing'; end if;
 foreach p in array array['d2180000-0000-4000-8000-000000000001'::uuid,'d2180000-0000-4000-8000-000000000002'::uuid,'d2180000-0000-4000-8000-000000000003'::uuid] loop
  begin
   insert into public.construction_reports(organization_id,site_id,author_id,body,photo_upload_id) values(public.current_user_org_id(),'c2180000-0000-4000-8000-000000000001',auth.uid(),'CI forbidden',p);
   raise exception 'invalid or duplicate photo accepted: %',p;
  exception when insufficient_privilege then null; end;
 end loop;
 begin
  insert into public.construction_reports(id,organization_id,site_id,author_id,body,photo_upload_id) values('e2180000-0000-4000-8000-000000000001',public.current_user_org_id(),'c2180000-0000-4000-8000-000000000001',auth.uid(),'CI rollback','d2180000-0000-4000-8000-000000000004');
  raise exception 'duplicate report ID accepted';
 exception when unique_violation then null; end;
 if not exists(select 1 from public.photo_uploads where id='d2180000-0000-4000-8000-000000000004' and status='pending' and site_id is null) then raise exception 'photo update did not roll back'; end if;
 begin
  insert into public.construction_reports(organization_id,site_id,author_id,body) values(public.current_user_org_id(),'c2180000-0000-4000-8000-000000000003',auth.uid(),'CI forbidden');
  raise exception 'cross-org report accepted';
 exception when insufficient_privilege then null; end;
 insert into public.construction_reports(organization_id,site_id,author_id,body) values(public.current_user_org_id(),'c2180000-0000-4000-8000-000000000001',auth.uid(),'CI text only');
 insert into public.construction_reports(organization_id,site_id,author_id,body,photo_upload_id) values(public.current_user_org_id(),'c2180000-0000-4000-8000-000000000001',auth.uid(),'CI already linked','d2180000-0000-4000-8000-000000000005');
 begin
  insert into public.construction_reports(organization_id,site_id,author_id,body,photo_upload_id) values(public.current_user_org_id(),'c2180000-0000-4000-8000-000000000001',auth.uid(),'CI repeated linked','d2180000-0000-4000-8000-000000000005');
  raise exception 'duplicate linked photo accepted';
 exception when insufficient_privilege then null; end;
 if (select count(*) from public.construction_reports where organization_id=public.current_user_org_id())<>3 then raise exception 'invalid report persisted'; end if;
end $test$;
reset role;
-- Independent report record deletion must not touch photo metadata or other tenants.
select set_config('request.jwt.claim.sub','',true);
insert into public.profiles(id,organization_id,name,role,access_template) values
 ('b2180000-0000-4000-8000-000000000003','a2180000-0000-4000-8000-000000000001','CI manager','employee','owner'),
 ('b2180000-0000-4000-8000-000000000004','a2180000-0000-4000-8000-000000000002','CI outsider manager','employee','owner');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2180000-0000-4000-8000-000000000001',true);
do $delete_test$
begin
 begin
  perform public.get_construction_report_delete_preview('e2180000-0000-4000-8000-000000000001');
  raise exception 'worker obtained report deletion preview';
 exception when insufficient_privilege then null; end;
 begin
  perform public.delete_construction_report_confirmed('e2180000-0000-4000-8000-000000000001','{}'::jsonb);
  raise exception 'worker deleted report';
 exception when insufficient_privilege then null; end;
end $delete_test$;
select set_config('request.jwt.claim.sub','b2180000-0000-4000-8000-000000000004',true);
do $delete_test$
begin
 begin
  perform public.get_construction_report_delete_preview('e2180000-0000-4000-8000-000000000001');
  raise exception 'cross-tenant preview accepted';
 exception when insufficient_privilege then null; end;
 begin
  perform public.delete_construction_report_confirmed('e2180000-0000-4000-8000-000000000001','{}'::jsonb);
  raise exception 'cross-tenant delete accepted';
 exception when insufficient_privilege then null; end;
end $delete_test$;
select set_config('request.jwt.claim.sub','b2180000-0000-4000-8000-000000000003',true);
do $delete_test$
declare v_preview jsonb; v_text_id uuid;
begin
 v_preview:=public.get_construction_report_delete_preview('e2180000-0000-4000-8000-000000000001');
 if v_preview->>'photoPreserved' is distinct from 'true' then raise exception 'photo preservation not disclosed'; end if;
 begin
  perform public.delete_construction_report_confirmed('e2180000-0000-4000-8000-000000000001',v_preview||'{"revision":"stale"}'::jsonb);
  raise exception 'forged preview accepted';
 exception when raise_exception then
  if sqlerrm <> '回報已變更，請重新確認' then raise; end if;
 end;
 perform public.delete_construction_report_confirmed('e2180000-0000-4000-8000-000000000001',v_preview);
 begin
  perform public.delete_construction_report_confirmed('e2180000-0000-4000-8000-000000000001',v_preview);
  raise exception 'duplicate report deletion accepted';
 exception when insufficient_privilege then null; end;
 select id into strict v_text_id from public.construction_reports where body='CI text only' and organization_id=public.current_user_org_id();
 perform public.delete_construction_report_confirmed(v_text_id,public.get_construction_report_delete_preview(v_text_id));
end $delete_test$;
reset role;
do $delete_test$
begin
 if exists(select 1 from public.construction_reports where id='e2180000-0000-4000-8000-000000000001' or body='CI text only') then raise exception 'report deletion not committed'; end if;
 if not exists(select 1 from public.photo_uploads where id='d2180000-0000-4000-8000-000000000001' and status='linked') then raise exception 'attached photo lost'; end if;
 if not exists(select 1 from public.construction_reports where photo_upload_id='d2180000-0000-4000-8000-000000000005') then raise exception 'unrelated report lost'; end if;
 if (select count(*) from public.audit_logs where action='construction_report.delete' and organization_id='a2180000-0000-4000-8000-000000000001')<>2 then raise exception 'report deletion audit count incorrect'; end if;
end $delete_test$;
-- Optional photo cleanup: legacy shared reference must reject the entire operation.
select set_config('request.jwt.claim.sub','',true);
insert into public.construction_reports(id,organization_id,site_id,author_id,body,photo_upload_id) values
 ('e2180000-0000-4000-8000-000000000009','a2180000-0000-4000-8000-000000000001','c2180000-0000-4000-8000-000000000001','b2180000-0000-4000-8000-000000000001','CI shared legacy reference','d2180000-0000-4000-8000-000000000005');
set local role authenticated;
select set_config('request.jwt.claim.sub','b2180000-0000-4000-8000-000000000003',true);
do $both_test$
declare v_id uuid; v_preview jsonb;
begin
 select id into strict v_id from public.construction_reports where body='CI already linked' and organization_id=public.current_user_org_id();
 v_preview:=public.get_construction_report_delete_preview(v_id);
 begin
  perform public.delete_construction_report_with_photo_confirmed(v_id,v_preview);
  raise exception 'shared photo deletion accepted';
 exception when raise_exception then
  if sqlerrm not like '照片為共用%' then raise; end if;
 end;
 if not exists(select 1 from public.construction_reports where id=v_id) then raise exception 'report lost after shared photo refusal'; end if;
 if exists(select 1 from public.photo_uploads where id='d2180000-0000-4000-8000-000000000005' and deletion_requested_at is not null) then raise exception 'shared photo marked'; end if;
end $both_test$;
reset role;
delete from public.construction_reports where id='e2180000-0000-4000-8000-000000000009';
set local role authenticated;
select set_config('request.jwt.claim.sub','b2180000-0000-4000-8000-000000000003',true);
do $both_test$
declare v_id uuid; v_preview jsonb;
begin
 select id into strict v_id from public.construction_reports where body='CI already linked' and organization_id=public.current_user_org_id();
 v_preview:=public.get_construction_report_delete_preview(v_id);
 begin
  perform public.delete_construction_report_with_photo_confirmed(v_id,v_preview||'{"revision":"stale"}'::jsonb);
  raise exception 'stale preview accepted';
 exception when raise_exception then
  if sqlerrm <> '回報已變更，請重新確認' then raise; end if;
 end;
 perform public.delete_construction_report_with_photo_confirmed(v_id,v_preview);
 if exists(select 1 from public.construction_reports where id=v_id) then raise exception 'report not deleted'; end if;
 if not exists(select 1 from public.photo_uploads where id='d2180000-0000-4000-8000-000000000005' and deletion_requested_at is not null and deletion_requested_by=auth.uid()) then raise exception 'atomic photo intent missing'; end if;
 if public.confirm_construction_photo_delete(array['d2180000-0000-4000-8000-000000000005'::uuid])<>1 then raise exception 'missing object confirmation failed'; end if;
end $both_test$;
reset role;
do $both_test$
begin
 if exists(select 1 from public.photo_uploads where id='d2180000-0000-4000-8000-000000000005') then raise exception 'photo metadata remains after confirmation'; end if;
 if not exists(select 1 from public.photo_uploads where id='d2180000-0000-4000-8000-000000000001') then raise exception 'unrelated photo removed'; end if;
end $both_test$;
rollback;

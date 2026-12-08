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
rollback;

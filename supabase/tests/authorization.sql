-- Synthetic fixtures only. Fail on any unexpected authorization result.
begin;
insert into public.organizations(id,name) values
('a0000000-0000-4000-8000-000000000001','CI organization A'),
('a0000000-0000-4000-8000-000000000002','CI organization B');
insert into public.profiles(id,organization_id,name,role,access_template,permission_overrides) values
('b0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','CI owner','boss','owner',null),
('b0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000001','CI supervisor','employee','admin',null),
('b0000000-0000-4000-8000-000000000003','a0000000-0000-4000-8000-000000000001','CI worker','employee','member',null),
('b0000000-0000-4000-8000-000000000004','a0000000-0000-4000-8000-000000000001','CI delegated','employee','member','{"quotes":true,"site_delete":true}'::jsonb),
('b0000000-0000-4000-8000-000000000005','a0000000-0000-4000-8000-000000000002','CI outsider','boss','owner',null);
-- Set JWT subject before inserting sites because legacy triggers derive the organization.
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
insert into public.sites(id,organization_id,name) values
('c0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001','CI site A');
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000005',true);
insert into public.sites(id,organization_id,name) values
('c0000000-0000-4000-8000-000000000002','a0000000-0000-4000-8000-000000000002','CI site B');
set local role authenticated;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000001',true);
do $$ begin
 if not public.current_user_feature_enabled('quotes') or not public.current_user_feature_enabled('site_delete') then raise exception 'owner feature regression'; end if;
 if not public.current_user_is_boss_like() then raise exception 'owner role regression'; end if;
 perform public.get_site_history_counts('c0000000-0000-4000-8000-000000000001');
 if public.photo_path_allowed('a0000000-0000-4000-8000-000000000002/b0000000-0000-4000-8000-000000000005/receipt-test.jpg',false) then raise exception 'cross-org attachment exposure'; end if;
end $$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);
do $$ begin
 if not public.current_user_feature_enabled('quotes') or public.current_user_feature_enabled('site_delete') or public.current_user_is_boss_like() then raise exception 'supervisor feature regression'; end if;
end $$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000003',true);
do $$ begin
 if public.current_user_feature_enabled('quotes') or public.current_user_feature_enabled('site_delete') then raise exception 'worker feature escalation'; end if;
 -- Verify actual table policies, not only helper return values.
 if exists(select 1 from public.sites where id='c0000000-0000-4000-8000-000000000002') then raise exception 'cross-org site SELECT allowed'; end if;
 delete from public.sites where id='c0000000-0000-4000-8000-000000000001';
 if found then raise exception 'worker site DELETE allowed'; end if;
 update public.sites set name='unauthorized change' where id='c0000000-0000-4000-8000-000000000002';
 if found then raise exception 'cross-org site UPDATE allowed'; end if;
 begin
  insert into public.employee_advances(organization_id,employee_id,employee_name,item,amount,status)
  values('a0000000-0000-4000-8000-000000000001',auth.uid(),'CI worker','CI forbidden settlement',100,'settled');
  raise exception 'worker inserted settled advance';
 exception when insufficient_privilege then null;
 end;
 insert into public.employee_advances(id,organization_id,employee_id,employee_name,item,amount,status)
 values('d0000000-0000-4000-8000-000000000001','a0000000-0000-4000-8000-000000000001',auth.uid(),'CI worker','CI valid advance',100,'open');
 update public.employee_advances set status='settled' where id='d0000000-0000-4000-8000-000000000001';
 if found then raise exception 'worker advance UPDATE allowed'; end if;
 if not exists(select 1 from public.employee_advances where id='d0000000-0000-4000-8000-000000000001' and status='open') then raise exception 'worker own advance SELECT failed'; end if;

 if not public.photo_path_allowed('a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000003/receipt-test.jpg',false) then raise exception 'own receipt blocked'; end if;
 if public.photo_path_allowed('a0000000-0000-4000-8000-000000000001/b0000000-0000-4000-8000-000000000002/receipt-test.jpg',false) then raise exception 'other receipt exposed'; end if;
 begin
  perform public.get_site_history_counts('c0000000-0000-4000-8000-000000000001');
  raise exception 'unexpected authorization success';
 exception when raise_exception then
  if sqlerrm not like '%無權檢查案件刪除%' then raise; end if;
 end;
end $$;
select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000004',true);
do $$ begin
 if not public.current_user_feature_enabled('quotes') or not public.current_user_feature_enabled('site_delete') then raise exception 'explicit grant ignored'; end if;
 perform public.get_site_history_counts('c0000000-0000-4000-8000-000000000001');
 begin
  perform public.get_site_history_counts('c0000000-0000-4000-8000-000000000002');
  raise exception 'unexpected cross-org success';
 exception when raise_exception then
  if sqlerrm not like '%找不到案件%' then raise; end if;
 end;
end $$;
reset role;
set local role anon;
select set_config('request.jwt.claim.sub','',true);
do $$ begin
 begin
  perform public.current_user_feature_enabled('quotes');
  raise exception 'anonymous function execution allowed';
 exception when insufficient_privilege then null;
 end;
end $$;
reset role;
rollback;

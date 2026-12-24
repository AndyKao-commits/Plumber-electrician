-- Additional synthetic Auth session and R2 catalog records for the application
-- roundtrip. The IDs are from the populated boundary fixture above.
INSERT INTO auth.sessions(id,user_id,created_at,updated_at)
VALUES ('98700000-0000-4000-8000-000000000001','b7100000-0000-4000-8000-000000000001',now(),now());
INSERT INTO r2_private.media_objects(id,organization_id,actor_id,site_id,purpose,object_key,content_type,byte_size,sha256,state)
VALUES ('98700000-0000-4000-8000-000000000002','a7100000-0000-4000-8000-000000000001',
 'b7100000-0000-4000-8000-000000000001','c7100000-0000-4000-8000-000000000001','site_photo',
 'a7100000-0000-4000-8000-000000000001/b7100000-0000-4000-8000-000000000001/r2/98700000-0000-4000-8000-000000000002',
 'image/png',100,repeat('a',64),'stored');

-- Give the synthetic unprovisioned Auth identity a disabled home profile so
-- this snapshot matches the cutover prerequisites. Its business access
-- remains denied. The standalone boundary matrix still tests an unlinked Auth.
-- Separately seed a historical profile whose Auth was previously removed.
INSERT INTO public.profiles(id,organization_id,name,role,access_template,account_status) VALUES
 ('b7100000-0000-4000-8000-000000000008','a7100000-0000-4000-8000-000000000001','CI disabled Auth','employee','member','disabled'),
 ('98700000-0000-4000-8000-000000000003','a7100000-0000-4000-8000-000000000001','CI archived worker','employee','member','disabled');

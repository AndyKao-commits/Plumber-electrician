-- Read-only application schema fingerprint; no business rows.
WITH app_tables AS (
 SELECT c.oid, n.nspname AS ns, c.relname AS name, c.relrowsecurity AS rls, c.relforcerowsecurity AS force_rls,
 pg_get_userbyid(c.relowner) AS owner, c.relacl, c.relowner, c.relpersistence, c.relreplident, c.reloptions
 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
 WHERE n.nspname IN ('public','private') AND c.relkind IN ('r','p')
), objects AS (
 SELECT 'table' AS kind, ns||'.'||name AS name, jsonb_build_object(
 'owner',owner,'rls',rls,'force_rls',force_rls,'persistence',relpersistence,'replica_identity',relreplident,'options',reloptions,
 'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,'type',format_type(a.atttypid,a.atttypmod),'not_null',a.attnotnull,'default',pg_get_expr(d.adbin,d.adrelid),'identity',a.attidentity,'generated',a.attgenerated,'acl',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.grantor,x.grantee,x.privilege_type,x.is_grantable),'[]') FROM (SELECT pg_get_userbyid(e.grantor) AS grantor,CASE WHEN e.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(e.grantee) END AS grantee,e.privilege_type,e.is_grantable FROM aclexplode(a.attacl) e) x)) ORDER BY a.attnum) FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum WHERE a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped),
 'acl',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.grantor,x.grantee,x.privilege_type,x.is_grantable),'[]') FROM (SELECT pg_get_userbyid(e.grantor) AS grantor,CASE WHEN e.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(e.grantee) END AS grantee,e.privilege_type,e.is_grantable FROM aclexplode(coalesce(t.relacl,acldefault('r',t.relowner))) e) x)
 ) AS definition FROM app_tables t
 UNION ALL
 SELECT 'constraint',t.ns||'.'||t.name||'.'||c.conname,jsonb_build_object('definition',pg_get_constraintdef(c.oid),'validated',c.convalidated) FROM pg_constraint c JOIN app_tables t ON t.oid=c.conrelid
 UNION ALL
 SELECT 'index',t.ns||'.'||t.name||'.'||ic.relname,jsonb_build_object('definition',pg_get_indexdef(i.indexrelid),'valid',i.indisvalid,'ready',i.indisready,'replica_identity',i.indisreplident) FROM pg_index i JOIN app_tables t ON t.oid=i.indrelid JOIN pg_class ic ON ic.oid=i.indexrelid
 UNION ALL
 SELECT 'trigger',t.ns||'.'||t.name||'.'||g.tgname,jsonb_build_object('definition',pg_get_triggerdef(g.oid),'enabled',g.tgenabled) FROM pg_trigger g JOIN app_tables t ON t.oid=g.tgrelid WHERE NOT g.tgisinternal
 UNION ALL
 SELECT 'policy',schemaname||'.'||tablename||'.'||policyname,to_jsonb(p) FROM pg_policies p WHERE schemaname IN ('public','private','storage')
 UNION ALL
 SELECT 'routine',n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',jsonb_build_object('source_md5',md5(pg_get_functiondef(p.oid)),'owner',pg_get_userbyid(p.proowner),'acl',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.grantor,x.grantee,x.privilege_type,x.is_grantable),'[]') FROM (SELECT pg_get_userbyid(e.grantor) AS grantor,CASE WHEN e.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(e.grantee) END AS grantee,e.privilege_type,e.is_grantable FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) e) x)) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('public','private') AND p.prokind IN ('f','p')
 UNION ALL
 SELECT 'enum',n.nspname||'.'||t.typname,jsonb_build_object('values',(SELECT jsonb_agg(e.enumlabel ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid=t.oid),'owner',pg_get_userbyid(t.typowner),'acl',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.grantor,x.grantee,x.privilege_type,x.is_grantable),'[]') FROM (SELECT pg_get_userbyid(e.grantor) AS grantor,CASE WHEN e.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(e.grantee) END AS grantee,e.privilege_type,e.is_grantable FROM aclexplode(coalesce(t.typacl,acldefault('T',t.typowner))) e) x)) FROM pg_type t JOIN pg_namespace n ON n.oid=t.typnamespace WHERE n.nspname IN ('public','private') AND t.typtype='e'
 UNION ALL
 SELECT 'schema',n.nspname,jsonb_build_object('owner',pg_get_userbyid(n.nspowner),'acl',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.grantor,x.grantee,x.privilege_type,x.is_grantable),'[]') FROM (SELECT pg_get_userbyid(e.grantor) AS grantor,CASE WHEN e.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(e.grantee) END AS grantee,e.privilege_type,e.is_grantable FROM aclexplode(coalesce(n.nspacl,acldefault('n',n.nspowner))) e) x)) FROM pg_namespace n WHERE n.nspname IN ('public','private')
)
SELECT kind,name,md5(definition::text) AS checksum FROM objects ORDER BY kind,name;

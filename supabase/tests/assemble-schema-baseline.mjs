// Assemble current schema references for isolated validation. No DB connection or writes.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
const dir = fileURLToPath(new URL('../schema/', import.meta.url))
const read = name => readFileSync(resolve(dir,name),'utf8')
const json = name => JSON.parse(read(name))
const die = message => { throw new Error(message) }
const assert = (condition,message) => { if (!condition) die(message) }
const q = name => '"' + name.replaceAll('"','""') + '"'
const lit = value => "'" + value.replaceAll("'","''") + "'"
const ident = (schema,name) => q(schema)+'.'+q(name)
const role = name => name === '' || name === 'PUBLIC' ? 'PUBLIC' : q(name)
const inv=json('inventory.json')
const sec=json('security_inventory.json')
const attrs=json('object_attributes.json')
const platform=json('platform_inventory.json')
const routines=json('routine_inventory.json').routines
const tableFiles=[...Object.keys(inv.groups).map(g=>g+'.sql'),'09_private.sql']
const routineFiles=['10_routines_private.sql','11_routines_public_01.sql','12_routines_public_02.sql','13_routines_public_03.sql','14_routines_public_04.sql']
const split = input => input.split(/\n(?=(?:CREATE TABLE |ALTER TABLE |CREATE (?:UNIQUE )?INDEX |CREATE (?:CONSTRAINT )?TRIGGER |CREATE POLICY |CREATE TYPE ))/).map(s=>s.trim()).filter(s=>s&&!s.startsWith('--'))
const stages={tables:[],keys:[],indexes:[],foreign:[],rls:[],triggers:[],policies:[]}
const seenTables=new Set()
for(const file of tableFiles){
  const source=read(file)
  // Captured files have one top-level generated command per block; multiline expressions stay intact.
  const start=source.indexOf('CREATE TABLE ')
  assert(start>=0,'No table DDL: '+file)
  for(const statement of split(source.slice(start))){
    assert(statement.endsWith(';'),'Incomplete DDL: '+file)
    if(statement.startsWith('CREATE TABLE ')){
      const match=statement.match(/^CREATE TABLE (public|private)\."([^"]+)"/)
      assert(match,'Unrecognized table: '+file)
      const key=match[1]+'.'+match[2]
      assert(!seenTables.has(key),'Duplicate table: '+key)
      seenTables.add(key);stages.tables.push(statement)
    }else if(/^ALTER TABLE .* ADD CONSTRAINT /.test(statement)){
      stages[/ ADD CONSTRAINT "[^"]+" FOREIGN KEY /.test(statement)?'foreign':'keys'].push(statement)
    }else if(/^CREATE (?:UNIQUE )?INDEX /.test(statement)) stages.indexes.push(statement)
    else if(/^CREATE (?:CONSTRAINT )?TRIGGER /.test(statement)||/^ALTER TABLE .* (?:ENABLE(?: ALWAYS| REPLICA)?|DISABLE) TRIGGER /.test(statement))stages.triggers.push(statement)
    else if(/^ALTER TABLE .* (?:ENABLE|FORCE) ROW LEVEL SECURITY/.test(statement))stages.rls.push(statement)
    else if(statement.startsWith('CREATE POLICY '))stages.policies.push(statement)
    else die('Unclassified statement: '+statement.slice(0,160))
  }
}
const expectedTables=sec.table_acl.map(t=>t.schema+'.'+t.table).sort()
assert(JSON.stringify([...seenTables].sort())===JSON.stringify(expectedTables),'Table inventory mismatch')
assert(seenTables.size===53,'Unexpected table count')
const typePolicy=read('09_types_storage.sql')
const types=typePolicy.split('\n').filter(s=>s.startsWith('CREATE TYPE '))
const firstPolicy=typePolicy.indexOf('CREATE POLICY ')
assert(firstPolicy>=0,'Missing Storage policy DDL')
const storagePolicies=split(typePolicy.slice(firstPolicy))
assert(types.length===9&&types.length===sec.enums.length&&storagePolicies.length===sec.external_policies.length,'Type or Storage policy inventory mismatch')
const definitions=[]
const seenRoutines=new Set()
for(const file of routineFiles){
  const source=read(file)
  const marker=/^-- (public|private)\.([^\n(]+)\((.*?)\)\n-- Source MD5: ([a-f0-9]{32})\n/gm
  const matches=[...source.matchAll(marker)]
  for(let i=0;i<matches.length;i++){
    const m=matches[i]
    const key=m[1]+'.'+m[2]+'('+m[3]+')'
    const meta=routines.find(x=>x.schema===m[1]&&x.name===m[2]&&x.args===m[3])
    assert(meta&&meta.checksum===m[4]&&!seenRoutines.has(key),'Routine inventory mismatch: '+key)
    const def=source.slice(m.index+m[0].length,matches[i+1]?.index??source.length).trimEnd()
    assert(def.startsWith('CREATE OR REPLACE ')&&def.endsWith(';'),'Invalid routine DDL: '+key)
    const candidates=[def+'\n',def.slice(0,-1)+'\n',def]
    assert(candidates.some(s=>s.length===meta.chars&&createHash('md5').update(s,'utf8').digest('hex')===meta.checksum),'Routine definition checksum mismatch: '+key)
    seenRoutines.add(key);definitions.push(def)
  }
}
assert(seenRoutines.size===routines.length&&routines.length===150,'Routine count mismatch')
assert(stages.policies.length===127&&storagePolicies.length===8,'Policy count mismatch')
assert(stages.triggers.filter(s=>s.startsWith('CREATE ')).length===90,'Trigger count mismatch')
assert(stages.keys.length+stages.foreign.length===304,'Constraint count mismatch')
assert(attrs.special_columns.length===0,'Special column attributes need explicit restore')
assert(attrs.table_attributes.every(t=>t.persistence==='p'&&t.replica_identity==='d'&&!t.options&&String(t.tablespace)==='0'&&!t.partition),'Special table attributes need explicit restore')
const privileges={a:'INSERT',r:'SELECT',w:'UPDATE',d:'DELETE',D:'TRUNCATE',x:'REFERENCES',t:'TRIGGER',m:'MAINTAIN',X:'EXECUTE',U:'USAGE',C:'CREATE'}
const allowedRoles=['','postgres','anon','authenticated','service_role','pg_database_owner','supabase_admin']
function aclItems(acl){
  assert(typeof acl==='string'&&acl.startsWith('{')&&acl.endsWith('}'),'Unsupported ACL representation')
  if(acl==='{}')return []
  return acl.slice(1,-1).split(',').map(item=>{
    const m=item.match(/^([a-z_]*)=([arwdDxtmXUC]*)(?:\/([a-z_]+))$/)
    assert(m&&allowedRoles.includes(m[1])&&allowedRoles.includes(m[3]),'Unknown ACL: '+item)
    return {grantee:m[1],rights:[...m[2]].map(c=>privileges[c]),grantor:m[3]}
  })
}
function restoreAcl(kind,target,acl,owner){
  const items=aclItems(acl)
  assert(items.every(a=>a.grantor===owner),'Unsupported delegated grant on '+target)
  const roles=[...new Set(['','postgres','anon','authenticated','service_role',owner,...items.map(a=>a.grantee)])]
  const out=['ALTER '+kind+' '+target+' OWNER TO '+q(owner)+';','REVOKE ALL PRIVILEGES ON '+kind+' '+target+' FROM '+roles.map(role).join(', ')+';']
  for(const item of items)if(item.rights.length)out.push('GRANT '+item.rights.join(', ')+' ON '+kind+' '+target+' TO '+role(item.grantee)+';')
  return out
}
const acl=[]
for(const t of sec.table_acl){
  const target=ident(t.schema,t.table)
  acl.push(...restoreAcl('TABLE',target,t.acl,t.owner))
  for(const c of t.column_acl){
    for(const item of aclItems(c.acl)){
      assert(item.grantor===t.owner,'Unsupported column grant')
      acl.push('GRANT '+item.rights.map(r=>r+' ('+q(c.column)+')').join(', ')+' ON TABLE '+target+' TO '+role(item.grantee)+';')
    }
  }
}
for(const r of routines)acl.push(...restoreAcl('FUNCTION',ident(r.schema,r.name)+'('+r.args+')',r.acl,r.owner))
for(const s of sec.schemas)acl.push(...restoreAcl('SCHEMA',q(s.name),s.acl,s.owner))
// Default ACL and managed extension roles are environment prerequisites, not changed by this candidate.
assert(attrs.type_acl.every(t=>t.acl===null&&t.owner==='postgres'),'Type grants require explicit restore')
const bucket=platform.bucket_config
assert(bucket.length===1&&bucket[0].id==='site-photos'&&bucket[0].public===false,'Unexpected bucket config')
const bucketSql='INSERT INTO storage.buckets (id,name,public,file_size_limit,allowed_mime_types) VALUES ('+lit(bucket[0].id)+','+lit(bucket[0].id)+',false,'+bucket[0].file_size_limit+',ARRAY['+bucket[0].allowed_mime_types.map(lit).join(',')+']::text[]) ON CONFLICT (id) DO NOTHING;'
const parts=[
'-- GENERATED BASELINE CANDIDATE. ISOLATED CI ONLY; NEVER RUN ON PRODUCTION.',
'-- Requires Supabase managed auth/storage/extensions, roles and PostgreSQL 17.',
'-- Not yet an approved initializer. Default ACL and cron activation require separate equivalence checks.',
'BEGIN;',
"DO $$ BEGIN IF current_setting('server_version_num')::int < 170000 THEN RAISE EXCEPTION 'PostgreSQL 17 required for exact MAINTAIN grants'; END IF; END $$;",
'SET LOCAL search_path = public, extensions;',
'CREATE SCHEMA IF NOT EXISTS private AUTHORIZATION postgres;',
...types,...stages.tables,
'SET LOCAL check_function_bodies = off;',...definitions,'SET LOCAL check_function_bodies = on;',
...stages.keys,...stages.indexes,...stages.foreign,...stages.rls,...stages.triggers,...stages.policies,
...acl,'COMMIT;'
]
// Managed Storage DDL must run as its administrator, not the application owner.
const storageParts=['BEGIN;','SET LOCAL search_path = public, extensions;',...storagePolicies,bucketSql,'COMMIT;']
if(process.argv.includes('--check')){
  console.log(JSON.stringify({tables:seenTables.size,routines:seenRoutines.size,constraints:stages.keys.length+stages.foreign.length,indexes:stages.indexes.length,policies:stages.policies.length+storagePolicies.length,triggers:stages.triggers.filter(s=>s.startsWith('CREATE ')).length,aclStatements:acl.length,postgresMajor:17,status:'static candidate only'},null,2))
}else if(process.argv.includes('--emit-app-sql')){
  process.stdout.write(parts.join('\n\n')+'\n')
}else if(process.argv.includes('--emit-storage-sql')){
  process.stdout.write(storageParts.join('\n\n')+'\n')
}else die('Use --check, --emit-app-sql or --emit-storage-sql; no connection or execution is supported.')

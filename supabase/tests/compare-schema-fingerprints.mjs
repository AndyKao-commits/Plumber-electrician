import { readFileSync } from 'node:fs'
const snapshot = JSON.parse(readFileSync(new URL('../schema/fingerprints.json',import.meta.url),'utf8')).objects
const mode=process.argv[3]
if(mode!==undefined&&mode!=='--after-erp-cleanup')throw new Error('Unsupported comparison mode')
const retired=new Set(['enum\tpublic.purchase_mode','enum\tpublic.purchase_status','enum\tpublic.emergency_limit_event_type','routine\tpublic.protect_purchase_approval_transition()'])
const expected=mode==='--after-erp-cleanup'?snapshot.filter(x=>!retired.has(x.kind+'\t'+x.name)):snapshot
if(mode==='--after-erp-cleanup'&&snapshot.length-expected.length!==4)throw new Error('Expected exactly four retired snapshot objects')
const actual = readFileSync(process.argv[2],'utf8').trimEnd().split('\n').filter(Boolean).map(line=>{
  const fields=line.split('\t')
  if(fields.length!==3||!/^[a-f0-9]{32}$/.test(fields[2])) throw new Error('Invalid fingerprint row: '+line)
  return {kind:fields[0],name:fields[1],checksum:fields[2]}
})
const key=o=>o.kind+'\t'+o.name
function map(rows){
  const result=new Map()
  for(const row of rows){
    if(result.has(key(row)))throw new Error('Duplicate fingerprint: '+key(row))
    result.set(key(row),row.checksum)
  }
  return result
}
const a=map(actual), e=map(expected)
const missing=[...e.keys()].filter(k=>!a.has(k))
const unexpected=[...a.keys()].filter(k=>!e.has(k))
const changed=[...e.keys()].filter(k=>a.has(k)&&a.get(k)!==e.get(k))
console.log(JSON.stringify({expected:e.size,actual:a.size,missing,unexpected,changed},null,2))
if(missing.length||unexpected.length||changed.length)process.exitCode=1
else console.log('Application schema fingerprints match the captured production catalog.')

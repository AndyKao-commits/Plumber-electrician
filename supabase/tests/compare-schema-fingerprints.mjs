import { readFileSync } from 'node:fs'
const expected = JSON.parse(readFileSync(new URL('../schema/fingerprints.json',import.meta.url),'utf8')).objects
if(expected.length!==881)throw new Error('Expected 881 retained catalog objects')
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

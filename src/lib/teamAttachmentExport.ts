import JSZip from 'jszip'
import { supabase } from './supabase'
import { isCanonicalWorkspaceCandidate,isPreviewReadOnly } from './supabaseConfig'
import { runOnlineOperation } from './onlineOperation'
import { downloadBlob } from './pdfHtml'

const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const extensions:Record<string,string>={'image/jpeg':'jpg','image/png':'png','image/webp':'webp','image/heic':'heic','image/heif':'heif'}
const maxBytes=32*1024*1024,maxFiles=25
export type AttachmentFile={id:string;path:string;byte_size:number;sha256:string;content_type:string}
export type AttachmentManifest={format:'eg-team-attachments-v1';organization_id:string;registered_count:number;blocked_count:number;unregistered_count:number;files:AttachmentFile[]}

export function validateAttachmentManifest(value:unknown,org:string):AttachmentManifest {
  const fail=()=>new Error('附件清冊不完整或團隊不符')
  const m=value as AttachmentManifest
  if(!m||m.format!=='eg-team-attachments-v1'||m.organization_id!==org||!uuid.test(org)||
    !Array.isArray(m.files)||m.files.length>10000||
    ![m.registered_count,m.blocked_count,m.unregistered_count].every(n=>Number.isSafeInteger(n)&&n>=0)||
    m.registered_count>10000||m.registered_count!==m.files.length+m.blocked_count)throw fail()
  const ids=new Set(),paths=new Set()
  for(const f of m.files){
    if(!f||typeof f.id!=='string'||!uuid.test(f.id)||ids.has(f.id)||typeof f.path!=='string'||paths.has(f.path)||
      new TextEncoder().encode(f.path).length>1024||f.path.split('/').length<3||f.path.split('/')[0]!==org||
      !uuid.test(f.path.split('/')[1]||'')||f.path.split('/').some(p=>!p||p==='.'||p==='..'||/[\\\u0000-\u001f\u007f]/.test(p))||
      !Number.isSafeInteger(f.byte_size)||f.byte_size<1||f.byte_size>15*1024*1024||
      typeof f.sha256!=='string'||!/^[a-f0-9]{64}$/.test(f.sha256)||!Object.hasOwn(extensions,f.content_type))throw fail()
    ids.add(f.id);paths.add(f.path)
  }
  return {format:m.format,organization_id:org,registered_count:m.registered_count,blocked_count:m.blocked_count,
    unregistered_count:m.unregistered_count,files:m.files.map(f=>({id:f.id,path:f.path,byte_size:f.byte_size,sha256:f.sha256,content_type:f.content_type}))}
}
export function attachmentBatches(manifest:AttachmentManifest):AttachmentFile[][]{
  const batches:AttachmentFile[][]=[]
  let batch:AttachmentFile[]=[],size=0
  for(const file of manifest.files){
    if(batch.length===maxFiles||size+file.byte_size>maxBytes){batches.push(batch);batch=[];size=0}
    batch.push(file);size+=file.byte_size
  }
  if(batch.length)batches.push(batch)
  return batches
}
function requireCandidate(org:string){
  if(!supabase||!isCanonicalWorkspaceCandidate()||isPreviewReadOnly()||!uuid.test(org))throw new Error('團隊附件匯出尚未開放')
}
async function readManifest(org:string,check:()=>void){
  check()
  const {data,error}=await supabase!.rpc('candidate_export_attachment_manifest',{p_organization:org})
  check()
  if(error?.code==='54000')throw new Error('附件清冊超出安全上限，請聯絡平台協助匯出。')
  if(error)throw new Error('無法確認團隊附件權限')
  return validateAttachmentManifest(data,org)
}
export async function loadTeamAttachmentManifest(org:string){
  requireCandidate(org)
  return runOnlineOperation(check=>readManifest(org,check))
}
export async function downloadTeamAttachmentBatch(manifest:AttachmentManifest,index:number){
  const org=manifest.organization_id
  requireCandidate(org)
  const expected=validateAttachmentManifest(manifest,org)
  const batches=attachmentBatches(expected),batch=batches[index]
  if(!Number.isInteger(index)||!batch)throw new Error('無效的附件批次')
  await runOnlineOperation(async check=>{
    // Reject a stale inventory/role before and after I/O. No server staging.
    const compare=async()=>{
      const current=await readManifest(org,check)
      if(JSON.stringify(current)!==JSON.stringify(expected))throw new Error('附件清冊已變更，請重新讀取')
    }
    await compare()
    const zip=new JSZip()
    const entries=[]
    for(const file of batch){
      check()
      const {data,error}=await supabase!.functions.invoke<Blob>('r2-media-read',{body:{paths:[file.path],action:'download'}})
      check()
      if(error||!(data instanceof Blob)||data.size!==file.byte_size)throw new Error('附件讀取失敗或大小不符，未產生本批下載')
      const bytes=await data.arrayBuffer()
      const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('')
      check()
      if(hash!==file.sha256)throw new Error('附件驗證失敗，未產生本批下載')
      const archive_path='files/'+file.id+'.'+extensions[file.content_type]
      zip.file(archive_path,bytes)
      entries.push({...file,archive_path})
    }
    await compare()
    zip.file('manifest.json',JSON.stringify({format:expected.format,organization_id:org,batch:index+1,batch_count:batches.length,
      registered_count:expected.registered_count,blocked_count:expected.blocked_count,unregistered_count:expected.unregistered_count,
      files:entries},null,2))
    const blob=await zip.generateAsync({type:'blob',compression:'STORE'})
    check()
    downloadBlob(blob,'engineering-attachments-'+org+'-'+String(index+1).padStart(3,'0')+'.zip')
  })
}

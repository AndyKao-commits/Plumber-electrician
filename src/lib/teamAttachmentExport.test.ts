import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import JSZip from 'jszip'
import { attachmentBatches,downloadTeamAttachmentBatch,loadTeamAttachmentManifest,type AttachmentManifest,validateAttachmentManifest } from './teamAttachmentExport'
const f=vi.hoisted(()=>({rpc:vi.fn(),invoke:vi.fn(),download:vi.fn(),online:true}))
vi.mock('./supabase',()=>({supabase:{rpc:f.rpc,functions:{invoke:f.invoke}}}))
vi.mock('./supabaseConfig',()=>({isCanonicalWorkspaceCandidate:()=>true,isPreviewReadOnly:()=>false}))
vi.mock('./pdfHtml',()=>({downloadBlob:f.download}))
vi.mock('@/lib/connectivity',()=>({isBrowserOnline:()=>f.online}))
const org='00000000-0000-4000-8000-000000000001',actor='00000000-0000-4000-8000-000000000002',id='00000000-0000-4000-8000-000000000003'
const file={id,path:org+'/'+actor+'/r2/'+id,byte_size:3,sha256:'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',content_type:'image/png'}
function manifest():AttachmentManifest{return {format:'eg-team-attachments-v1',organization_id:org,registered_count:1,blocked_count:0,unregistered_count:0,files:[{...file}]}}
let events:EventTarget
beforeEach(()=>{vi.resetAllMocks();f.online=true;events=new EventTarget();vi.stubGlobal('window',events);f.rpc.mockResolvedValue({data:manifest(),error:null});f.invoke.mockResolvedValue({data:new Blob(['abc']),error:null})})
afterEach(()=>vi.unstubAllGlobals())
describe('owner R2 attachment portability',()=>{
 it('verifies actual bytes and downloads a ZIP with a path inventory',async()=>{
  const m=await loadTeamAttachmentManifest(org)
  await downloadTeamAttachmentBatch(m,0)
  expect(f.invoke).toHaveBeenCalledExactlyOnceWith('r2-media-read',{body:{paths:[file.path],action:'download'}})
  const zip=await JSZip.loadAsync(await f.download.mock.calls[0][0].arrayBuffer())
  expect(await zip.file('files/'+id+'.png')!.async('string')).toBe('abc')
  expect(JSON.parse(await zip.file('manifest.json')!.async('string')).files[0].path).toBe(file.path)
 })
 it('rejects other-team paths and traversal',()=>{
  for(const path of [actor+'/'+org+'/r2/'+id,org+'/'+actor+'/../file']){
   expect(()=>validateAttachmentManifest({...manifest(),files:[{...file,path}]},org)).toThrow()
  }
 })
 it('rejects hash mismatch, changed catalog and interruption',async()=>{
  f.invoke.mockResolvedValueOnce({data:new Blob(['bad']),error:null})
  await expect(downloadTeamAttachmentBatch(manifest(),0)).rejects.toThrow(/驗證失敗/)
  f.rpc.mockResolvedValueOnce({data:{...manifest(),unregistered_count:1},error:null})
  await expect(downloadTeamAttachmentBatch(manifest(),0)).rejects.toThrow(/已變更/)
  f.invoke.mockImplementationOnce(async()=>{events.dispatchEvent(new Event('offline'));return {data:new Blob(['abc']),error:null}})
  await expect(downloadTeamAttachmentBatch(manifest(),0)).rejects.toThrow(/中斷/)
  expect(f.download).not.toHaveBeenCalled()
  expect(f.invoke).toHaveBeenCalledTimes(2)
 })
 it('limits each batch by file count and memory size',()=>{
  const m=manifest();m.files=Array.from({length:26},()=>({...file,byte_size:1}))
  expect(attachmentBatches(m).map(x=>x.length)).toEqual([25,1])
  m.files=Array.from({length:5},()=>({...file,byte_size:15*1024*1024}))
  expect(attachmentBatches(m).map(x=>x.length)).toEqual([2,2,1])
 })
})

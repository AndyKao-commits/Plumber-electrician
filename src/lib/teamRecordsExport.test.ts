import { afterEach,beforeEach,describe,expect,it,vi } from 'vitest'
import { downloadTeamRecords,teamRecordDatasets } from './teamRecordsExport'
const f=vi.hoisted(()=>({rpc:vi.fn(),download:vi.fn(),candidate:true,online:true}))
vi.mock('./supabase',()=>({supabase:{rpc:f.rpc}}))
vi.mock('./supabaseConfig',()=>({isCanonicalWorkspaceCandidate:()=>f.candidate,isPreviewReadOnly:()=>false}))
vi.mock('./pdfHtml',()=>({downloadBlob:f.download}))
vi.mock('@/lib/connectivity',()=>({isBrowserOnline:()=>f.online}))
const org='00000000-0000-4000-8000-000000000001',other='00000000-0000-4000-8000-000000000002'
function snapshot(){
  return {format:'eg-team-records-v1',organization_id:org,exported_at:'2026-12-23T00:00:00Z',attachments_included:false,
    records:Object.fromEntries(teamRecordDatasets.map(k=>[k,k==='organizations'?[{id:org}]:[]])),
    counts:Object.fromEntries(teamRecordDatasets.map(k=>[k,k==='organizations'?1:0]))}
}
let events:EventTarget
beforeEach(()=>{vi.resetAllMocks();f.candidate=true;f.online=true;events=new EventTarget();vi.stubGlobal('window',events)})
afterEach(()=>vi.unstubAllGlobals())
describe('candidate team records export',()=>{
  it('downloads original database JSON, with explicit organization and no retry',async()=>{
    const raw=JSON.stringify(snapshot())
    f.rpc.mockResolvedValue({data:raw,error:null})
    await downloadTeamRecords(org)
    expect(f.rpc).toHaveBeenCalledExactlyOnceWith('candidate_export_team_records',{p_organization:org})
    const [blob,filename]=f.download.mock.calls[0]
    expect(await blob.text()).toBe(raw)
    expect(filename).toContain(org)
  })
  it('rejects foreign rows and missing datasets',async()=>{
    const data=snapshot();data.records.sites=[{organization_id:other} as never];data.counts.sites=1
    f.rpc.mockResolvedValue({data:JSON.stringify(data),error:null})
    await expect(downloadTeamRecords(org)).rejects.toThrow(/團隊不符/)
    const incomplete=snapshot();delete incomplete.records.sites
    f.rpc.mockResolvedValue({data:JSON.stringify(incomplete),error:null})
    await expect(downloadTeamRecords(org)).rejects.toThrow(/不完整/)
    expect(f.download).not.toHaveBeenCalled()
  })
  it('fails closed on size limit, legacy mode and interruption',async()=>{
    f.rpc.mockResolvedValue({data:null,error:{code:'54000'}})
    await expect(downloadTeamRecords(org)).rejects.toThrow(/上限/)
    f.candidate=false
    await expect(downloadTeamRecords(org)).rejects.toThrow(/尚未開放/)
    f.candidate=true
    f.rpc.mockImplementation(async()=>{events.dispatchEvent(new Event('offline'));return {data:JSON.stringify(snapshot()),error:null}})
    await expect(downloadTeamRecords(org)).rejects.toThrow(/中斷/)
    expect(f.rpc).toHaveBeenCalledTimes(2)
    expect(f.download).not.toHaveBeenCalled()
  })
})

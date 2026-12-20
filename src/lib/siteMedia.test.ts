import { describe, expect, it, vi, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { signSiteMedia, downloadSiteMedia, removeSiteMedia } from './siteMedia'
const r2='org/user/r2/id'
const legacy='org/user/old.jpg'
describe('mixed site media providers',()=>{
  afterEach(()=>vi.unstubAllEnvs())
  it('activated alias is never read or deleted through legacy Storage',async()=>{
    vi.stubEnv('VITE_R2_MEDIA_WRITE_ENABLED','true')
    const from=vi.fn()
    const rpc=vi.fn(async()=>({data:'r2',error:null}))
    const invoke=vi.fn(async(name:string)=>({data:name==='r2-media-delete'?{path:legacy,deleted:true}:{files:[{path:legacy,signedUrl:'r2-url'}]}}))
    const client={storage:{from},rpc,functions:{invoke}} as unknown as SupabaseClient
    expect(await signSiteMedia(client,[legacy])).toEqual(new Map([[legacy,'r2-url']]))
    await removeSiteMedia(client,[legacy])
    expect(from).not.toHaveBeenCalled()
    expect(invoke).toHaveBeenLastCalledWith('r2-media-delete',{body:{path:legacy}})
  })
  it('deletes R2 through verified endpoint and legacy only through Storage',async()=>{
    const remove=vi.fn(async()=>({error:null}))
    const invoke=vi.fn(async()=>({data:{path:r2,deleted:true}}))
    const client={storage:{from:()=>({remove})},functions:{invoke}} as unknown as SupabaseClient
    await removeSiteMedia(client,[legacy,r2,r2])
    expect(invoke).toHaveBeenCalledExactlyOnceWith('r2-media-delete',{body:{path:r2}})
    expect(remove).toHaveBeenCalledExactlyOnceWith([legacy])
  })
  it('does not fall back or continue on uncertain R2 removal',async()=>{
    const from=vi.fn()
    const invoke=vi.fn(async()=>({data:{path:r2,deleted:false}}))
    const client={storage:{from},functions:{invoke}} as unknown as SupabaseClient
    await expect(removeSiteMedia(client,[r2,legacy])).rejects.toThrow()
    expect(from).not.toHaveBeenCalled()
  })
  it('routes only the R2 namespace through the authenticated signer and preserves legacy',async()=>{
    const createSignedUrls=vi.fn(async()=>({data:[{path:legacy,signedUrl:'legacy-url'}]}))
    const invoke=vi.fn(async()=>({data:{files:[{path:r2,signedUrl:'r2-url'},{path:'unexpected',signedUrl:'bad'}]}}))
    const client={storage:{from:()=>({createSignedUrls})},functions:{invoke}} as unknown as SupabaseClient
    expect(await signSiteMedia(client,[legacy,r2])).toEqual(new Map([[legacy,'legacy-url'],[r2,'r2-url']]))
    expect(createSignedUrls).toHaveBeenCalledWith([legacy],3600)
    expect(invoke).toHaveBeenCalledWith('r2-media-read',{body:{paths:[r2]}})
  })
  it('never falls back to Supabase on an R2 denial',async()=>{
    const from=vi.fn()
    const invoke=vi.fn(async()=>({error:new Error('denied')}))
    const client={storage:{from},functions:{invoke}} as unknown as SupabaseClient
    expect(await signSiteMedia(client,[r2])).toEqual(new Map())
    await downloadSiteMedia(client,r2)
    expect(from).not.toHaveBeenCalled()
    expect(invoke).toHaveBeenLastCalledWith('r2-media-read',{body:{paths:[r2],action:'download'}})
  })
})

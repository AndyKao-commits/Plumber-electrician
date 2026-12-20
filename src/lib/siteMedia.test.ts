import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { signSiteMedia, downloadSiteMedia } from './siteMedia'
const r2='org/user/r2/id'
const legacy='org/user/old.jpg'
describe('mixed site media providers',()=>{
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

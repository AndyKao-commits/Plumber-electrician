import { describe, expect, it } from 'vitest'
import { coverBlob, formatStorageBytes, parseTeamStorageUsage, personalCoverPath, storageUsageState } from './workspaceStorage'

const own='00000000-0000-4000-8000-000000000001'
const data={organization_id:own,used_bytes:'469699',quota_bytes:'2000000000',object_count:5,unknown_size_count:0}
describe('real team storage usage',()=>{
  it('displays actual measured bytes rather than rounded zero',()=>{
    const usage=parseTeamStorageUsage(data,own)
    expect(formatStorageBytes(usage.usedBytes)).toBe('469.7 KB')
    expect(storageUsageState(usage).complete).toBe(true)
  })
  it('rejects cross-tenant or invalid totals',()=>{
    expect(()=>parseTeamStorageUsage(data,'other')).toThrow()
    for(const bad of [{...data,unknown_size_count:6},{...data,used_bytes:-1},{...data,used_bytes:'Infinity'},{...data,quota_bytes:420},{...data,used_bytes:'9007199254740992'}]) expect(()=>parseTeamStorageUsage(bad,own)).toThrow()
  })
  it('distinguishes unknown sizes and clamps the bar without hiding over-quota totals',()=>{
    const unknown=parseTeamStorageUsage({...data,unknown_size_count:1},own)
    expect(storageUsageState(unknown).complete).toBe(false)
    const near=parseTeamStorageUsage({...data,used_bytes:'1600000000'},own)
    expect(storageUsageState(near).nearQuota).toBe(true)
    expect(storageUsageState(near).overQuota).toBe(false)
    const over=parseTeamStorageUsage({...data,used_bytes:'2200000000'},own)
    expect(storageUsageState(over)).toMatchObject({barPercentage:100,overQuota:true,nearQuota:true})
  })
})
describe('personal workspace cover',()=>{
  it('uses one fixed path per verified account',()=>{
    expect(personalCoverPath(own)).toBe(own+'/cover.jpg')
    expect(()=>personalCoverPath('../another-account')).toThrow()
  })
  it('accepts bounded JPEG data only',()=>{
    const jpeg='data:image/jpeg;base64,'+btoa(String.fromCharCode(255,216,255,217))
    expect(coverBlob(jpeg).size).toBe(4)
    expect(coverBlob(jpeg).type).toBe('image/jpeg')
    for(const input of ['data:image/png;base64,abcd','data:image/jpeg;base64,abcd','https://example.org/cover.jpg','data:image/jpeg;base64,'+'A'.repeat(270000)]) expect(()=>coverBlob(input)).toThrow()
  })
})

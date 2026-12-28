import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUser } from '@/domain/types'
import { supabaseRepos } from './supabaseRepos'

const db = vi.hoisted(() => ({ candidate:false,rpc:vi.fn(),from: vi.fn(), update: vi.fn(), eq: vi.fn(), select: vi.fn(), single: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { from: db.from,rpc:db.rpc } }))
vi.mock('./supabaseConfig',()=>({isCanonicalWorkspaceCandidate:()=>db.candidate}))
const actor = { id: '11111111-1111-1111-1111-111111111111', organizationId: '22222222-2222-2222-2222-222222222222', role: 'boss' } as AppUser

describe('profile repository update fallback', () => {
  beforeEach(() => {
    vi.resetAllMocks();db.candidate=false
    db.from.mockReturnValue({ update: db.update })
    db.update.mockReturnValue({ eq: db.eq })
    db.eq.mockReturnValue({ select: db.select })
    db.select.mockReturnValue({ single: db.single })
  })
  afterEach(() => {vi.restoreAllMocks();vi.unstubAllGlobals()})

  it.each([
    { message: 'network error on role_group_name column' },
    { code: '42501', message: 'permission denied for access_template column' },
    { code: '42703', message: 'column nickname does not exist' },
  ])('does not repeat UPDATE on unrelated error %j', async (error) => {
    db.single.mockResolvedValue({ data: null, error })
    await expect(supabaseRepos.updateProfile(actor, actor.id, { name: '測試成員' })).rejects.toThrow()
    expect(db.update).toHaveBeenCalledTimes(1)
  })

  it('preserves fallback for a definite missing optional return column', async () => {
    db.single.mockResolvedValueOnce({ data: null, error: { code: '42703', message: 'column profiles.role_group_name does not exist' } })
      .mockResolvedValueOnce({ data: { id: actor.id, organization_id: actor.organizationId, name: '測試成員', role: 'boss' }, error: null })
    const audit = vi.spyOn(supabaseRepos, 'appendAuditLog').mockImplementation(async () => undefined as never)
    await expect(supabaseRepos.updateProfile(actor, actor.id, { name: '測試成員' })).resolves.toMatchObject({ id: actor.id })
    expect(db.update).toHaveBeenCalledTimes(2)
    expect(db.select.mock.calls[0][0]).toContain('role_group_name')
    expect(db.select.mock.calls[1][0]).not.toContain('role_group_name')
    // The database trigger owns the audit in the same transaction.
    expect(audit).not.toHaveBeenCalled()
  })
})

describe('candidate team-only status operation',()=>{
 const target='33333333-3333-3333-3333-333333333333'
 beforeEach(()=>{
  vi.resetAllMocks();db.candidate=true
  vi.stubGlobal('window',new EventTarget())
  db.rpc.mockResolvedValue({data:{id:target,organization_id:actor.organizationId,name:'師傅',role:'employee',account_status:'disabled'},error:null})
 })
 afterEach(()=>vi.unstubAllGlobals())
 it('changes only status with scoped RPC, preserving unrelated profile fields',async()=>{
  await expect(supabaseRepos.updateProfile(actor,target,{accountStatus:'disabled'})).resolves.toMatchObject({id:target,accountStatus:'disabled'})
  expect(db.rpc).toHaveBeenCalledWith('candidate_set_member_status',{p_target:target,p_status:'disabled'})
  expect(db.from).not.toHaveBeenCalled()
 })
 it('rejects self, non-owner, mixed fields and inconsistent response without fallback',async()=>{
  await expect(supabaseRepos.updateProfile(actor,actor.id,{accountStatus:'disabled'})).rejects.toThrow()
  await expect(supabaseRepos.updateProfile({...actor,role:'employee'},target,{accountStatus:'disabled'})).rejects.toThrow()
  await expect(supabaseRepos.updateProfile(actor,target,{accountStatus:'disabled',name:'changed'})).rejects.toThrow()
  expect(db.rpc).not.toHaveBeenCalled()
  db.rpc.mockResolvedValue({data:{id:target,organization_id:actor.id,account_status:'disabled'},error:null})
  await expect(supabaseRepos.updateProfile(actor,target,{accountStatus:'disabled'})).rejects.toThrow()
  expect(db.rpc).toHaveBeenCalledOnce();expect(db.from).not.toHaveBeenCalled()
 })
})

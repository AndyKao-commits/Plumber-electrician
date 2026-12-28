import { describe, expect, it, vi } from 'vitest'
vi.mock('./repositories/client',()=>({sb:()=>({rpc:vi.fn()})}))
import { candidateLiffEpoch } from './candidateLiffScope'
const epoch='a0000000-0000-4000-8000-000000000001'
describe('candidate LIFF route parameter contract',()=>{
 it('allows the unchanged static menu or one selection epoch',()=>{
  expect(candidateLiffEpoch('')).toBeNull()
  expect(candidateLiffEpoch('?ws='+epoch)).toBe(epoch)
 })
 it.each(['?ws=','?ws='+epoch+'&ws='+epoch,'?org='+epoch,'?ws='+epoch+'&amount=800','?liff.state='+epoch])('rejects ambiguous / prefilled entry %s',search=>{
  expect(()=>candidateLiffEpoch(search)).toThrow()
 })
})

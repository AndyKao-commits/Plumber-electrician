import { describe, expect, it } from 'vitest'
import { liffEntryForPath, liffApplicationSearch, unresolvedLiffRedirect } from './liffEntry'
describe('LIFF pre-router entry contract',()=>{
 it('only resolves exact shared and dedicated endpoints',()=>{
  expect(liffEntryForPath('/liff/')).toBe('hub')
  expect(liffEntryForPath('/liff/location')).toBe('location')
  expect(liffEntryForPath('/liff/todos')).toBe('hub')
  expect(liffEntryForPath('/login')).toBeNull()
  expect(liffEntryForPath('/liff/attendance/extra')).toBeNull()
 })
 it('never interprets the primary redirect as a business query',()=>{
  expect(unresolvedLiffRedirect('?liff.state=%2Fexpense%3Fws%3Dabc','')).toBe(true)
  expect(unresolvedLiffRedirect('','#access_token=redacted')).toBe(true)
  expect(unresolvedLiffRedirect('?code=redacted','')).toBe(true)
  expect(unresolvedLiffRedirect('?ws=123','')).toBe(false)
 })
 it('keeps the epoch while excluding SDK navigation metadata from application parameters only after init',()=>{
  const query='?ws=123&liff.referrer=https%3A%2F%2Fexample.invalid&lineAppVersion=1'
  expect(liffApplicationSearch(query,false)).toBe(query)
  expect(liffApplicationSearch(query,true)).toBe('?ws=123')
  expect(liffApplicationSearch('?ws=123&ws=456&amount=800',true)).toBe('?ws=123&ws=456&amount=800')
 })
})

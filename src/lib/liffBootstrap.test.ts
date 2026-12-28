import { afterEach, describe, expect, it, vi } from 'vitest'
const {init,isInClient,isLoggedIn}=vi.hoisted(()=>({init:vi.fn(),isInClient:vi.fn(),isLoggedIn:vi.fn()}))
vi.mock('@line/liff',()=>({default:{init,isInClient,isLoggedIn}}))
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.resetModules();init.mockReset();isInClient.mockReset();isLoggedIn.mockReset()})
describe('LIFF SDK initialization before app routing',()=>{
 it('waits for the configured SDK to resolve primary state before exposing app search',async()=>{
  const location={pathname:'/liff',search:'?liff.state=%2Fexpense%3Fws%3D123',hash:''}
  vi.stubGlobal('window',{location})
  vi.stubEnv('VITE_LIFF_ID','1234567890-Shared')
  let finish!:()=>void
  isInClient.mockReturnValue(true)
  isLoggedIn.mockReturnValue(true)
  init.mockImplementation(()=>new Promise<void>(resolve=>{finish=resolve}))
  const app=await import('./liffApp')
  let result:boolean|undefined
  const pending=app.bootstrapLiffEntry().then(ok=>{result=ok})
  expect(init).toHaveBeenCalledWith({liffId:'1234567890-Shared'})
  expect(result).toBeUndefined()
  location.search='?ws=123&liff.referrer=redacted'
  finish()
  await pending
  expect(result).toBe(true)
  expect(app.isAuthenticatedLiffDocument()).toBe(true)
  expect(app.currentLiffApplicationSearch(location.search)).toBe('?ws=123')
 })
 it('fails closed if SDK leaves redirect state or credentials unresolved',async()=>{
  vi.stubGlobal('window',{location:{pathname:'/liff/attendance',search:'?liff.state=unresolved',hash:''}})
  vi.stubEnv('VITE_LIFF_ID_ATTENDANCE','1234567890-Clock')
  init.mockResolvedValue(undefined)
  const app=await import('./liffApp')
  expect(await app.bootstrapLiffEntry()).toBe(false)
  expect(app.isAuthenticatedLiffDocument()).toBe(false)
  expect(init).toHaveBeenCalledWith({liffId:'1234567890-Clock'})
 })
 it('does not initialize a dedicated clock app on the shared hub',async()=>{
  vi.stubGlobal('window',{location:{pathname:'/liff',search:'?liff.state=unresolved',hash:''}})
  vi.stubEnv('VITE_LIFF_ID','')
  vi.stubEnv('VITE_LIFF_ID_ATTENDANCE','1234567890-Clock')
  const app=await import('./liffApp')
  expect(await app.bootstrapLiffEntry()).toBe(false)
  expect(init).not.toHaveBeenCalled()
 })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { beginOnlineOperation } from './onlineOperation'
import { supabaseRepos } from './supabaseRepos'
const db = vi.hoisted(() => ({ rpc: vi.fn(), remove: vi.fn(), storageFrom: vi.fn() }))
vi.mock('./supabase', () => ({ supabase: { rpc: db.rpc, storage: { from: db.storageFrom } } }))
const id = '33333333-3333-4333-8333-333333333333'
const path = 'org/user/photo.jpg'
describe('photo deletion confirmation', () => {
 const events = new EventTarget()
 let connection: ReturnType<typeof beginOnlineOperation>
 beforeEach(() => {
  vi.resetAllMocks()
  connection = beginOnlineOperation(events, () => true)
  db.storageFrom.mockReturnValue({ remove: db.remove })
  db.rpc.mockResolvedValueOnce({data:[{id,storage_path:path,object_exists:true}],error:null})
 })
 afterEach(() => connection.dispose())
 it('does not finalize after Storage error', async () => {
  db.remove.mockResolvedValue({error:{message:'network failed'}})
  await expect(supabaseRepos.deletePhotoUploads([id],connection.assertConnected)).rejects.toThrow(/尚未確認/)
  expect(db.rpc).toHaveBeenCalledTimes(1)
 })
 it('does not finalize after interruption and reconnect', async () => {
  db.remove.mockImplementation(async () => { events.dispatchEvent(new Event('offline')); events.dispatchEvent(new Event('online')); return {error:null} })
  await expect(supabaseRepos.deletePhotoUploads([id],connection.assertConnected)).rejects.toThrow(/尚未確認/)
  expect(db.rpc).toHaveBeenCalledTimes(1)
 })
 it('requires exact confirmation from the server', async () => {
  db.remove.mockResolvedValue({error:null})
  db.rpc.mockResolvedValueOnce({data:0,error:null})
  await expect(supabaseRepos.deletePhotoUploads([id],connection.assertConnected)).rejects.toThrow(/尚未確認/)
  expect(db.rpc).toHaveBeenCalledTimes(2)
 })
 it('allows an explicitly restarted deletion to confirm missing object without another remove', async () => {
  db.rpc.mockReset().mockResolvedValueOnce({data:[{id,storage_path:path,object_exists:false}],error:null}).mockResolvedValueOnce({data:1,error:null})
  await expect(supabaseRepos.deletePhotoUploads([id],connection.assertConnected)).resolves.toBe(1)
  expect(db.remove).not.toHaveBeenCalled()
 })
})

describe('explicit site media cleanup', () => {
 const events = new EventTarget()
 let connection: ReturnType<typeof beginOnlineOperation>
 beforeEach(() => {
  vi.resetAllMocks()
  connection = beginOnlineOperation(events, () => true)
  db.storageFrom.mockReturnValue({ remove: db.remove })
  db.rpc.mockResolvedValueOnce({data:[{storage_path:path,object_exists:true}],error:null})
 })
 afterEach(() => connection.dispose())
 it('only removes server-returned paths and confirms after Storage success', async () => {
  db.remove.mockResolvedValue({error:null})
  db.rpc.mockResolvedValueOnce({data:1,error:null})
  await expect(supabaseRepos.confirmSiteMediaCleanup(id,connection.assertConnected)).resolves.toBe(1)
  expect(db.remove).toHaveBeenCalledWith([path])
  expect(db.rpc).toHaveBeenLastCalledWith('confirm_site_purge_cleanup',{p_site_id:id})
 })
 it('does not confirm or retry after a partial Storage failure', async () => {
  db.remove.mockResolvedValue({error:{message:'partial failure'}})
  await expect(supabaseRepos.confirmSiteMediaCleanup(id,connection.assertConnected)).rejects.toThrow(/不會自動補送/)
  expect(db.remove).toHaveBeenCalledTimes(1)
  expect(db.rpc).toHaveBeenCalledTimes(1)
 })
 it('does not confirm after an interruption even if reconnected', async () => {
  db.remove.mockImplementation(async () => {events.dispatchEvent(new Event('offline'));events.dispatchEvent(new Event('online'));return {error:null}})
  await expect(supabaseRepos.confirmSiteMediaCleanup(id,connection.assertConnected)).rejects.toThrow(/人工確認/)
  expect(db.rpc).toHaveBeenCalledTimes(1)
 })
 it('manually confirms a catalog-missing object without a second Storage removal', async () => {
  db.rpc.mockReset().mockResolvedValueOnce({data:[{storage_path:path,object_exists:false}],error:null}).mockResolvedValueOnce({data:1,error:null})
  await expect(supabaseRepos.confirmSiteMediaCleanup(id,connection.assertConnected)).resolves.toBe(1)
  expect(db.remove).not.toHaveBeenCalled()
 })
})

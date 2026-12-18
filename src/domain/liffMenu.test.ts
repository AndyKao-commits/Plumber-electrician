import { describe, expect, it } from 'vitest'
import { liffMenuItems } from './liffMenu'

describe('LINE workspace menu', () => {
  it('uses the approved six-button order for the owner', () => {
    expect(liffMenuItems({role:'boss'}).map(item=>item.path)).toEqual([
      '/liff/photos','/liff/attendance','/liff/location','/liff/expense','/liff/todos','/',
    ])
  })
  it('respects a member permission override for both attendance and location', () => {
    expect(liffMenuItems({role:'employee',accessTemplate:'member',permissionOverrides:{attendance:false,photos:false}}).map(item=>item.path)).toEqual([
      '/liff/expense','/liff/todos','/',
    ])
  })
  it('only shows the main website if every work feature is disabled', () => {
    expect(liffMenuItems({role:'employee',accessTemplate:'member',permissionOverrides:{attendance:false,photos:false,expenses:false,todos:false}}).map(item=>item.path)).toEqual(['/'])
  })
  it('does not render any private menu for an anonymous user', () => {
    expect(liffMenuItems(null)).toEqual([])
  })
})

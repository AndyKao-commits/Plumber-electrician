import { describe, expect, it } from 'vitest'
import { mapsNavigationUrl } from './mapsNav'

describe('mapsNavigationUrl', () => {
  it('builds Google Maps directions URL', () => {
    const url = mapsNavigationUrl('台北市內湖區成功路')
    expect(url).toContain('https://www.google.com/maps/dir/')
    expect(url).toContain(encodeURIComponent('台北市內湖區成功路'))
  })

  it('uses the updated address rather than the previous destination', () => {
    const previous = mapsNavigationUrl('台北市錦州街')
    const updated = mapsNavigationUrl('新北市板橋區文化路')
    expect(updated).not.toBe(previous)
    expect(updated).toContain(encodeURIComponent('新北市板橋區文化路'))
  })

  it('returns null for blank address', () => {
    expect(mapsNavigationUrl('   ')).toBeNull()
  })
})

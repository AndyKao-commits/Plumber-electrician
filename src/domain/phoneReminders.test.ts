import { describe, expect, it } from 'vitest'
import { reminderMessages, reminderPayload, reminderWindow, validPushEndpoint } from '../../supabase/functions/web-push-reminders/messages'

describe('Taipei weekday reminders', () => {
  it.each([
    ['2026-12-13T23:29:59Z', null], ['2026-12-13T23:30:00Z', 'morning'],
    ['2026-12-13T23:34:59Z', 'morning'], ['2026-12-13T23:35:00Z', null],
    ['2026-12-14T03:59:59Z', null], ['2026-12-14T04:00:00Z', 'noon'],
    ['2026-12-14T04:05:00Z', null], ['2026-12-14T08:59:59Z', null],
    ['2026-12-14T09:00:00Z', 'evening'], ['2026-12-14T09:05:00Z', null],
    ['2026-12-18T09:00:00Z', 'evening'], ['2026-12-18T23:30:00Z', null],
    ['2026-12-19T04:00:00Z', null], ['2026-12-20T09:00:00Z', null],
    ['2026-12-20T23:30:00Z', 'morning'],
  ])('%s maps to %s', (date, slot) => {
    expect(reminderWindow(new Date(date))?.slot ?? null).toBe(slot)
  })
  it('uses the Taipei date across a UTC day boundary', () => {
    expect(reminderWindow(new Date('2026-12-13T23:30:00Z'))?.date).toBe('2026-12-14')
  })
  it('contains 12 distinct messages per slot and only safe destinations', () => {
    for (const slot of ['morning', 'noon', 'evening'] as const) {
      expect(new Set(reminderMessages[slot]).size).toBe(12)
      for (let i = 0; i < 12; i++) {
        const payload = reminderPayload(slot, i, '2026-12-14')
        expect(payload.body.length).toBeGreaterThan(10)
        expect(payload.url).toBe(slot === 'noon' ? '/' : '/attendance')
      }
    }
  })
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/Qabc',
  ])('allows a known push service: %s', endpoint => expect(validPushEndpoint(endpoint)).toBe(true))
  it.each([
    'http://fcm.googleapis.com/fcm/send/a', 'https://localhost/push', 'https://127.0.0.1/push',
    'https://fcm.googleapis.com.evil.test/fcm/send/a', 'https://fcm.googleapis.com@evil.test/fcm/send/a',
    'https://evil.test@fcm.googleapis.com/fcm/send/a', 'https://fcm.googleapis.com:8443/fcm/send/a',
    'https://web.push.apple.com/Qa#secret', 'https://fcm.googleapis.com/admin', 'bad-url',
  ])('blocks unsafe push targets: %s', endpoint => expect(validPushEndpoint(endpoint)).toBe(false))
})

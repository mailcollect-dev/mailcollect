// Browser notifications (lite) helpers.
import { describe, expect, it } from 'vitest'
import type { WsEvent } from '@mailcollect/shared'
import {
  BROWSER_NOTIFY_KEY,
  notificationText,
  readBrowserNotifyChoice,
  shouldNotify,
  writeBrowserNotifyChoice,
} from '../shared/utils/notify'

describe('browser notifications helpers', () => {
  it('builds sender + subject text for message_ingested only', () => {
    const ev = {
      type: 'message_ingested',
      message: { id: 'm1', from: 'ci@x.test', subject: 'Build failed', snippet: 'pipeline exploded' },
    } as unknown as WsEvent
    expect(notificationText(ev)).toEqual({ id: 'm1', title: 'ci@x.test — Build failed', body: 'pipeline exploded' })
    expect(notificationText({ type: 'state_changed', messageId: 'm1' })).toBeNull()
    expect(notificationText({ type: 'rule_changed' })).toBeNull()
  })

  it('opt-in choice round-trips through storage and defaults off', () => {
    const mem = new Map<string, string>()
    const storage = {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => void mem.set(k, v),
    }
    expect(readBrowserNotifyChoice(storage)).toBe(false)
    writeBrowserNotifyChoice(storage, true)
    expect(mem.get(BROWSER_NOTIFY_KEY)).toBe('on')
    expect(readBrowserNotifyChoice(storage)).toBe(true)
    writeBrowserNotifyChoice(storage, false)
    expect(readBrowserNotifyChoice(storage)).toBe(false)
    expect(readBrowserNotifyChoice(null)).toBe(false)
  })

  it('requires both opt-in and granted permission', () => {
    expect(shouldNotify(true, 'granted')).toBe(true)
    expect(shouldNotify(false, 'granted')).toBe(false)
    expect(shouldNotify(true, 'denied')).toBe(false)
    expect(shouldNotify(true, 'default')).toBe(false)
    expect(shouldNotify(true, undefined)).toBe(false)
  })
})

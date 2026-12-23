// Browser notifications (lite) — Mailpit parity item. Pure helpers so the
// behaviour is unit-tested (app/test/notify.test.ts); the layout owns the
// browser Notification API side. Opt-in is per browser (localStorage), on top
// of the browser permission: both must be on before a notification fires.
import type { WsEvent } from '@mailcollect/shared'

export const BROWSER_NOTIFY_KEY = 'mc-browser-notify'

export interface NotificationText {
  id: string
  title: string
  body: string
}

/** Sender + subject (+ snippet as body) for a message_ingested event; null for other events. */
export function notificationText(event: WsEvent): NotificationText | null {
  if (event.type !== 'message_ingested') return null
  const m = event.message
  return {
    id: m.id,
    title: `${m.from || 'unknown sender'} — ${m.subject || '(no subject)'}`,
    body: m.snippet ?? '',
  }
}

export function readBrowserNotifyChoice(storage: Pick<Storage, 'getItem'> | null | undefined): boolean {
  try {
    return storage?.getItem(BROWSER_NOTIFY_KEY) === 'on'
  } catch {
    return false
  }
}

export function writeBrowserNotifyChoice(storage: Pick<Storage, 'setItem'> | null | undefined, on: boolean): void {
  try {
    storage?.setItem(BROWSER_NOTIFY_KEY, on ? 'on' : 'off')
  } catch {
    // private mode / disabled storage: preference simply is not persisted
  }
}

/** Both the per-browser opt-in and the browser permission must be granted. */
export function shouldNotify(choiceOn: boolean, permission: string | undefined): boolean {
  return choiceOn && permission === 'granted'
}

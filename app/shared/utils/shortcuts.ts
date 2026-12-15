// Keyboard shortcut model — pure, unit-tested in app/test/shortcuts.test.ts.
// The inbox page feeds key presses in; this module owns the keymap, sequence
// handling (`g i`) and the typing-target guard.

export interface ShortcutDef {
  id: string
  /** space-separated chord, e.g. "j" or "g i" */
  keys: string
  label: string
}

export const SHORTCUT_DEFS: readonly ShortcutDef[] = [
  { id: 'next', keys: 'j', label: 'Next message' },
  { id: 'prev', keys: 'k', label: 'Previous message' },
  { id: 'open', keys: 'Enter', label: 'Open selected message' },
  { id: 'archive', keys: 'e', label: 'Archive' },
  { id: 'unread', keys: 'u', label: 'Mark as unread' },
  { id: 'star', keys: 's', label: 'Star / unstar' },
  { id: 'delete', keys: '#', label: 'Delete' },
  { id: 'goInbox', keys: 'g i', label: 'Go to inbox' },
  { id: 'toggleThreads', keys: 't', label: 'Toggle threading' },
  { id: 'search', keys: '/', label: 'Focus search' },
  { id: 'help', keys: '?', label: 'Shortcut cheatsheet' },
]

/** Longest chord length in presses — bounds the pending buffer. */
export const MAX_CHORD = SHORTCUT_DEFS.reduce((m, d) => Math.max(m, d.keys.split(' ').length), 0)

export function shortcutByKey(keys: string): ShortcutDef | undefined {
  return SHORTCUT_DEFS.find(d => d.keys === keys)
}

export interface ShortcutMatch {
  action: string | null
  /** presses still waiting for a chord continuation */
  pending: string[]
}

/**
 * Pure chord resolver. Feed each keypress with the pending buffer from the
 * previous call. A chord wins over a single-key match only when the full
 * sequence matches ("g i"); a lone "i" after "g" falls through to normal
 * single-key matching so unknown chord tails never swallow keys silently.
 */
export function resolveShortcut(pending: readonly string[], key: string): ShortcutMatch {
  const seq = [...pending, key]
  const chord = shortcutByKey(seq.join(' '))
  if (chord) return { action: chord.id, pending: [] }
  const partial = SHORTCUT_DEFS.some(d => d.keys.startsWith(seq.join(' ') + ' '))
  if (partial && seq.length < MAX_CHORD) return { action: null, pending: seq }
  // pending did not form a chord — retry just this key as a fresh press
  if (seq.length > 1) return resolveShortcut([], key)
  const single = shortcutByKey(key)
  return { action: single ? single.id : null, pending: [] }
}

/** Guard: shortcuts must not fire while the user is typing. */
export function isEditableTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || typeof el.tagName !== 'string') return false
  const tag = el.tagName.toUpperCase()
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true
}

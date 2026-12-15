import { describe, expect, it } from 'vitest'
import {
  MAX_CHORD, SHORTCUT_DEFS, isEditableTarget, resolveShortcut, shortcutByKey,
} from '../shared/utils/shortcuts'

describe('shortcut map', () => {
  it('covers the specced bindings', () => {
    const keys = SHORTCUT_DEFS.map(d => d.keys)
    for (const required of ['j', 'k', 'e', 'u', 's', '#', 'g i', '?']) {
      expect(keys).toContain(required)
    }
  })

  it('resolves single keys', () => {
    expect(resolveShortcut([], 'j')).toEqual({ action: 'next', pending: [] })
    expect(resolveShortcut([], '#')).toEqual({ action: 'delete', pending: [] })
    expect(resolveShortcut([], '?')).toEqual({ action: 'help', pending: [] })
  })

  it('resolves the g-i chord across two presses', () => {
    const first = resolveShortcut([], 'g')
    expect(first.action).toBeNull()
    expect(first.pending).toEqual(['g'])
    const second = resolveShortcut(first.pending, 'i')
    expect(second).toEqual({ action: 'goInbox', pending: [] })
  })

  it('falls back to single-key match when a chord tail is unknown', () => {
    // "g" then "j" -> "j" still navigates, pending cleared
    const afterG = resolveShortcut([], 'g')
    expect(resolveShortcut(afterG.pending, 'j')).toEqual({ action: 'next', pending: [] })
  })

  it('ignores unknown keys and clears pending', () => {
    const afterG = resolveShortcut([], 'g')
    expect(resolveShortcut(afterG.pending, 'q')).toEqual({ action: null, pending: [] })
  })

  it('has no duplicate ids and sane chord bounds', () => {
    const ids = SHORTCUT_DEFS.map(d => d.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(MAX_CHORD).toBe(2)
    expect(shortcutByKey('j i')).toBeUndefined()
  })
})

describe('typing guard', () => {
  it('blocks inputs/textareas/contenteditable', () => {
    const tag = (t: string) => ({ tagName: t, isContentEditable: false })
    expect(isEditableTarget(tag('input'))).toBe(true)
    expect(isEditableTarget(tag('textarea'))).toBe(true)
    expect(isEditableTarget({ tagName: 'div', isContentEditable: true })).toBe(true)
    expect(isEditableTarget(tag('button'))).toBe(false)
    expect(isEditableTarget(null)).toBe(false)
  })
})

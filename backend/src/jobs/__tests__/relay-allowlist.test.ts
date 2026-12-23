// Parsing + aliases/domains for MC_FORWARD_ALLOWLIST.
import { describe, expect, it } from 'vitest'
import { parseForwardAllowlist } from '../relay.js'

describe('parseForwardAllowlist', () => {
  it('null for unset/blank', () => {
    expect(parseForwardAllowlist(undefined)).toBeNull()
    expect(parseForwardAllowlist('')).toBeNull()
    expect(parseForwardAllowlist(' , , ')).toBeNull()
  })

  it('matches exact addresses, @domains and bare domains (incl. subdomains)', () => {
    const list = parseForwardAllowlist(' QA@Example.com , @Corp.test, partner.example ')
    expect(list).not.toBeNull()
    expect(list!.allows('qa@example.com')).toBe(true)
    expect(list!.allows('QA@EXAMPLE.COM')).toBe(true)
    expect(list!.allows('anyone@corp.test')).toBe(true)
    expect(list!.allows('anyone@partner.example')).toBe(true)
    expect(list!.allows('anyone@eu.partner.example')).toBe(true)
    expect(list!.allows('anyone@notpartner.example')).toBe(false)
    expect(list!.allows('other@example.com')).toBe(false)
    expect(list!.allows('nonsense')).toBe(false)
  })
})

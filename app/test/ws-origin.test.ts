// WebSocket origin-check helper (VH-01): hostile Origin must be refused.
import { describe, expect, it } from 'vitest'
import { isCrossOriginRequest, normalizeHost } from '../server/utils/wsOrigin'

function req(headers: Record<string, string>) {
  return { headers }
}

describe('websocket origin guard', () => {
  it('accepts same-origin upgrades and originless clients', () => {
    expect(isCrossOriginRequest(req({}))).toBe(false)
    expect(isCrossOriginRequest(req({ host: 'mail.example.com', origin: 'https://mail.example.com' }))).toBe(false)
    expect(isCrossOriginRequest(req({ host: 'localhost:3137', origin: 'http://localhost:3137' }))).toBe(false)
    expect(isCrossOriginRequest(req({ host: 'mail.example.com:443', origin: 'https://mail.example.com' }))).toBe(false)
  })
  it('refuses cross-origin, malformed and opaque origins', () => {
    expect(isCrossOriginRequest(req({ host: 'mail.example.com', origin: 'http://evil.example' }))).toBe(true)
    expect(isCrossOriginRequest(req({ host: 'mail.example.com', origin: 'https://mail.example.com:8443' }))).toBe(true)
    expect(isCrossOriginRequest(req({ host: 'mail.example.com', origin: 'null' }))).toBe(true)
    expect(isCrossOriginRequest(req({ host: 'mail.example.com', origin: 'not a url' }))).toBe(true)
    expect(isCrossOriginRequest(req({ origin: 'http://evil.example' }))).toBe(true)
  })
  it('normalizes default ports', () => {
    expect(normalizeHost('example.com:80')).toBe('example.com')
    expect(normalizeHost('example.com:443')).toBe('example.com')
  })
})

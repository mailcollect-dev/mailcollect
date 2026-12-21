import { describe, expect, it } from 'vitest'
import { formatDate, formatRelative, formatSize, displayName, initials, headersToText, headerCase } from '../shared/utils/format'

const NOW = new Date('2026-12-14T12:00:00Z')

describe('formatSize', () => {
  it('formats across units', () => {
    expect(formatSize(0)).toBe('0 B')
    expect(formatSize(999)).toBe('999 B')
    expect(formatSize(1000)).toBe('1.00 kB')
    expect(formatSize(1500)).toBe('1.50 kB')
    expect(formatSize(1_500_000)).toBe('1.50 MB')
    expect(formatSize(2_500_000_000)).toBe('2.50 GB')
  })
  it('handles garbage', () => {
    expect(formatSize(-1)).toBe('—')
    expect(formatSize(Number.NaN)).toBe('—')
  })
})

describe('formatDate', () => {
  it('shows HH:MM for today', () => {
    expect(formatDate('2026-12-14T09:14:00Z', { now: NOW })).toBe('09:14')
  })
  it('shows Mon D within the same year', () => {
    const out = formatDate('2026-03-02T10:00:00Z', { now: NOW })
    expect(out).toBe('Mar 2')
  })
  it('includes the year for older dates', () => {
    const out = formatDate('2025-12-01T08:00:00Z', { now: NOW })
    expect(out).toBe('Dec 1, 2025')
  })
  it('handles invalid input', () => {
    expect(formatDate('not-a-date')).toBe('—')
  })
})

describe('formatRelative', () => {
  it('buckets by age', () => {
    expect(formatRelative('2026-12-14T11:59:30Z', { now: NOW })).toBe('just now')
    expect(formatRelative('2026-12-14T11:45:00Z', { now: NOW })).toBe('15m ago')
    expect(formatRelative('2026-12-14T09:00:00Z', { now: NOW })).toBe('3h ago')
    expect(formatRelative('2026-12-11T12:00:00Z', { now: NOW })).toBe('3d ago')
  })
})

describe('address helpers', () => {
  it('extracts display names', () => {
    expect(displayName('"Alice Nguyen" <alice@acme.dev>')).toBe('Alice Nguyen')
    expect(displayName('bob@acme.dev')).toBe('Bob')
  })
  it('builds initials', () => {
    expect(initials('"Bob Okafor" <bob@x.io>')).toBe('BO')
    expect(initials('alice@x.io')).toBe('AL')
  })
})

describe('headersToText', () => {
  it('renders Name: value lines joined with CRLF', () => {
    expect(headersToText([
      { name: 'From', value: 'a@b.example' },
      { name: 'Subject', value: 'hi there' },
    ])).toBe('From: a@b.example\r\nSubject: hi there')
  })
  it('empty list -> empty string', () => {
    expect(headersToText([])).toBe('')
  })
})

describe('headerCase', () => {
  it('title-cases hyphenated header names', () => {
    expect(headerCase('x-custom-header')).toBe('X-Custom-Header')
    expect(headerCase('content-type')).toBe('Content-Type')
  })
  it('uppercases known acronyms', () => {
    expect(headerCase('message-id')).toBe('Message-ID')
    expect(headerCase('mime-version')).toBe('MIME-Version')
  })
})

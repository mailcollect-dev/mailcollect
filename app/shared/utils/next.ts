// ?next= handling shared by the auth middleware and the login page (nits N1).
// Only same-site absolute paths survive the round-trip: no absolute URLs, no
// protocol-relative '//host' forms — otherwise the deep-link restore after a
// silent refresh (or a re-login) could be pointed at another site.
export function safeNextPath(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0) return null
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return null
  try {
    // also reject anything that re-parses with a different meaning (backslash
    // tricks, embedded scheme): URL('/x', 'http://i') keeps same-site paths.
    const u = new URL(raw, 'http://internal.invalid')
    if (u.origin !== 'http://internal.invalid') return null
    return u.pathname + u.search + u.hash
  } catch {
    return null
  }
}

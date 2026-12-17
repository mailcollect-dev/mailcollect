import { randomBytes } from 'node:crypto'
import { ApiTokenCreateRequest } from '@mailcollect/shared'
import type { ApiTokenInfo } from '#shared/types'
import { audit, requireAuthed } from '../../../../utils/auth'
import { parseBody } from '../../../../utils/http'
import { db, nextId } from '../../../../utils/store'

// Canonical path (real-backend contract): POST /auth/tokens — create a
// personal API token. The plaintext token is returned exactly once in this
// response; the list endpoint only ever shows the display prefix.
// (Mock stores the plaintext; the real backend argon2-hashes.)
export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  const user = requireAuthed(event)
  const body = await parseBody(event, ApiTokenCreateRequest)
  const d = db()
  const token = `mc_${randomBytes(16).toString('base64url')}`
  const info: ApiTokenInfo = {
    id: nextId('tok'),
    label: body.label ?? 'unnamed',
    prefix: `${token.slice(0, 11)}…`,
    createdAt: new Date().toISOString(),
    expiresAt: body.expiresAt ?? null,
  }
  d.tokens.push({ token, userId: user.id, info })
  audit(user.email, 'token.create', info.label)
  return { token, info }
})

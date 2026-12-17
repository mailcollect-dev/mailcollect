// Error envelope per ARCHITECTURE §3: { error: { code, message, details? } }.
// Codes come from shared ERROR_CODES; the HTTP mapping lives here so every
// route raises ApiError instead of hand-rolling replies.
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ErrorEnvelope } from '@mailcollect/shared'
import { ERROR_CODES } from '@mailcollect/shared'

export type ApiErrorCode = (typeof ERROR_CODES)[number]

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ApiErrorCode,
    message: string,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

export function envelope(code: ApiErrorCode, message: string, details?: unknown): ErrorEnvelope {
  return details === undefined
    ? { error: { code, message } }
    : { error: { code, message, details } }
}

/** True when the Fastify error carries a usable HTTP status (rate limit, payload too large…). */
function statusFromFastifyError(err: FastifyError): number {
  const s = err.statusCode
  return typeof s === 'number' && s >= 400 && s <= 599 ? s : 500
}

export function setErrorHandlers(app: FastifyInstance, logger?: { error(obj: unknown, msg?: string): void }): void {
  app.setErrorHandler((err: Error, _req: FastifyRequest, reply: FastifyReply) => {
    if (err instanceof ApiError) {
      return reply.code(err.status).send(envelope(err.code, err.message, err.details))
    }
    const fe = err as FastifyError
    // @fastify/jwt auth failures get their own codes (ARCHITECTURE §3).
    if (fe.name === 'FastifyJwtExpired') {
      return reply.code(401).send(envelope('AUTH_TOKEN_EXPIRED', 'access token expired'))
    }
    if (fe.name === 'FastifyJwtInvalidSignature' || fe.name === 'FastifyJwtMalformedToken' || fe.name === 'FastifyJwtInvalidToken') {
      return reply.code(401).send(envelope('AUTH_INVALID', 'invalid access token'))
    }
    if (fe.name === 'FastifyValidationError' || fe.name === 'FastifyUnhandledSchemaError') {
      return reply.code(400).send(envelope('VALIDATION', fe.message))
    }
    if (fe.statusCode === 429) {
      return reply.code(429).send(envelope('RATE_LIMITED', 'too many requests'))
    }
    // L2 backlog (ARCHITECTURE §3 intent): a request whose media type has no
    // parser (application/xml, text/plain after app.ts dropped the built-in
    // text parser…) is an UNSUPPORTED_MEDIA_TYPE contract error — the body
    // never reached validation. Fastify raises FST_ERR_CTP_INVALID_MEDIA_TYPE
    // (415) at the content-type stage. Malformed-JSON bodies (400) still fall
    // through to the VALIDATION mapping below.
    if (fe.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE' || fe.statusCode === 415) {
      return reply.code(415).send(envelope('UNSUPPORTED_MEDIA_TYPE', fe.message))
    }
    // Fastify content-type errors (malformed JSON body…) carry a client-side
    // 4xx status: surface them as VALIDATION envelopes instead of masking them
    // as 500 INTERNAL.
    const s = statusFromFastifyError(fe)
    if (s >= 400 && s < 500 && s !== 404) {
      return reply.code(s).send(envelope('VALIDATION', fe.message))
    }
    logger?.error({ err: fe.message, type: fe.name }, 'unhandled request error')
    return reply.code(500).send(envelope('INTERNAL', 'internal server error'))
  })

  app.setNotFoundHandler((req: FastifyRequest, reply: FastifyReply) => {
    reply
      .code(404)
      .send(envelope('NOT_FOUND', `no route: ${req.method} ${req.url}`))
  })
}

/**
 * True when a thrown error is a UNIQUE-constraint violation. Drizzle wraps the
 * driver error: the outer Error message is "Failed query: ..." and the real
 * signal lives in err.cause (node:sqlite: {code:'ERR_SQLITE_ERROR', errcode};
 * postgres-js: {code:'23505'}). Matching only err.message silently mismaps
 * these to 500 INTERNAL (critic L1 repro).
 */
export function isUniqueViolation(err: unknown): boolean {
  const seen = new Set<unknown>()
  let cur: unknown = err
  while (cur && !seen.has(cur)) {
    seen.add(cur)
    if (typeof cur === 'object') {
      const o = cur as { errcode?: number; code?: string | number; message?: string; cause?: unknown }
      if (typeof o.errcode === 'number' && (o.errcode === 19 || o.errcode === 1555 || o.errcode === 2067)) return true
      if (o.code === '23505' || o.code === 23505) return true
      if (typeof o.message === 'string' && /unique constraint failed|duplicate key value/i.test(o.message)) return true
      cur = o.cause
    } else break
  }
  return false
}

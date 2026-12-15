// Error envelope helpers implementing the shared contract:
// { error: { code, message, details? } } with SCREAMING_SNAKE codes.
import type { H3Event } from 'h3'
import type { z } from 'zod'
import { ListQuery as ListQuerySchema } from '@mailcollect/shared'
import { ERROR_HTTP_STATUS } from '#shared/types'

export type ErrCode =
  | 'AUTH_REQUIRED' | 'AUTH_INVALID' | 'AUTH_TOKEN_EXPIRED' | 'FORBIDDEN' | 'NOT_FOUND'
  | 'CONFLICT' | 'VALIDATION' | 'RATE_LIMITED' | 'RULE_DENY' | 'INTERNAL' | 'UPSTREAM_UNAVAILABLE'

export function fail(code: ErrCode, message: string, details?: unknown): never {
  // Nuxt/h3 serializes thrown errors through their `data` field; the client-side
  // apiFetch unwraps `error.data.data.error` back into the shared envelope.
  throw createError({
    statusCode: ERROR_HTTP_STATUS[code] ?? 500,
    statusMessage: code,
    message,
    data: { error: { code, message, ...(details === undefined ? {} : { details }) } },
  })
}

export async function parseBody<T extends z.ZodType>(event: H3Event, schema: T): Promise<z.infer<T>> {
  const raw = await readBody(event)
  const parsed = schema.safeParse(raw)
  if (!parsed.success) {
    fail('VALIDATION', 'Request body failed validation', parsed.error.issues.map(i => ({ path: i.path.join('.'), message: i.message })))
  }
  return parsed.data
}

/** ListQuery lives in the query string; coerce JSON-ish params before zod. */
export function parseListQuery(event: H3Event) {
  const q = getQuery(event)
  const coerced: Record<string, unknown> = {}
  for (const key of ['query', 'folder', 'read', 'from', 'to', 'subject', 'before', 'after', 'cursor'] as const) {
    if (typeof q[key] === 'string' && q[key] !== '') coerced[key] = q[key]
  }
  if (typeof q.limit === 'string' && q.limit !== '') coerced.limit = Number(q.limit)
  if (typeof q.starred === 'string') coerced.starred = q.starred === 'true'
  const parsed = ListQuerySchema.safeParse(coerced)
  if (!parsed.success) {
    fail('VALIDATION', 'Invalid query parameters', parsed.error.issues.map(i => ({ path: i.path.join('.'), message: i.message })))
  }
  return parsed.data
}

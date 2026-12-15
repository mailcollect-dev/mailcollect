// Nitro error handler: every API error is serialized as the shared top-level
// ErrorEnvelope { error: { code, message, details? } } — never the h3 debug
// shape (no stacks, no url/statusCode wrapper). ARCHITECTURE §3.
import { ERROR_HTTP_STATUS } from '#shared/types'

const STATUS_TO_CODE: Record<number, string> = {
  400: 'VALIDATION', 401: 'AUTH_REQUIRED', 403: 'FORBIDDEN', 404: 'NOT_FOUND',
  409: 'CONFLICT', 422: 'VALIDATION', 426: 'INTERNAL', 429: 'RATE_LIMITED',
  500: 'INTERNAL', 502: 'UPSTREAM_UNAVAILABLE', 503: 'INTERNAL', 504: 'UPSTREAM_UNAVAILABLE',
}

interface EnvelopeError extends Error {
  statusCode?: number
  statusMessage?: string
  data?: { error?: { code?: string, message?: string, details?: unknown } }
}

export default defineNitroErrorHandler((error: EnvelopeError, event) => {
  const fromHandler = error?.data?.error
  const knownCodes = Object.keys(ERROR_HTTP_STATUS)
  const fallback = STATUS_TO_CODE[error?.statusCode ?? 500] ?? 'INTERNAL'
  const code = knownCodes.includes(fromHandler?.code ?? '') ? fromHandler!.code! : fallback
  const statusCode = ERROR_HTTP_STATUS[code] ?? 500
  const message = fromHandler?.message ?? (error?.statusCode && error.statusCode < 500 ? error.message : 'Internal server error') || code
  setResponseStatus(event, statusCode, code)
  setHeader(event, 'content-type', 'application/json')
  setHeader(event, 'cache-control', 'no-cache')
  const body: Record<string, unknown> = { error: { code, message } }
  if (fromHandler?.details !== undefined) body.error = { ...body.error as object, details: fromHandler.details }
  return send(event, JSON.stringify(body, null, 2))
})

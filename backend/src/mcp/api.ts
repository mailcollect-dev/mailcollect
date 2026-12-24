// In-process API client for the MCP tools. Every tool is a thin wrapper over an
// existing /api/v1 route handler, called with Fastify's `app.inject()` and the
// caller's forwarded credentials — so auth, namespace access, visibility,
// validation and the error envelope all stay in one place (the routes).
import type { FastifyInstance } from 'fastify'
import { ErrorEnvelope } from '@mailcollect/shared'
import { ToolError, errorTextFromEnvelope } from './errors.js'

export interface ApiScope {
  /** Raw Authorization header of the MCP request (if any). */
  authorization?: string
  /** Raw Cookie header of the MCP request (if any). */
  cookie?: string
  /** Default namespace slug (the MCP request's X-MailCollect-Namespace header, else default). */
  namespace?: string
}

export type QueryValue = string | number | boolean | undefined | null
export type QueryInput = Record<string, QueryValue>

/** Minimal parse contract satisfied by zod schemas (and anything with parse). */
export interface Parser<T> {
  parse(input: unknown): T
}

export interface InjectedApi {
  getJson<T>(path: string, query: QueryInput | undefined, schema: Parser<T>, namespace?: string): Promise<T>
  requestJson<T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    opts: { query?: QueryInput; body?: unknown; schema: Parser<T>; namespace?: string },
  ): Promise<T>
  /** Raw bytes (GET /messages/:id/raw, attachments...). */
  getRaw(path: string, namespace?: string): Promise<{ bytes: Buffer; contentType: string | null }>
}

export const API_PREFIX = '/api/v1'

function headerString(value: string | number | string[] | undefined): string | undefined {
  if (value === undefined) return undefined
  return Array.isArray(value) ? value.join(', ') : String(value)
}

export function buildApiUrl(path: string, query?: QueryInput): string {
  const qs = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue
    qs.append(key, String(value))
  }
  const suffix = qs.toString()
  return suffix ? `${path}?${suffix}` : path
}

interface RawResponse {
  status: number
  headers: Record<string, string | number | string[] | undefined>
  raw: Buffer
  url: string
  method: string
}

export function createInjectedApi(app: FastifyInstance, scope: ApiScope): InjectedApi {
  const headersFor = (namespace: string | undefined): Record<string, string> => {
    const headers: Record<string, string> = { accept: 'application/json' }
    if (scope.authorization) headers.authorization = scope.authorization
    if (scope.cookie) headers.cookie = scope.cookie
    const ns = (namespace ?? scope.namespace ?? '').trim().toLowerCase()
    if (ns && ns !== 'default') headers['x-mailcollect-namespace'] = ns
    return headers
  }

  async function send(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    opts: { query?: QueryInput; body?: unknown; namespace?: string },
  ): Promise<RawResponse> {
    const url = buildApiUrl(`${API_PREFIX}${path}`, opts.query)
    const res = await app.inject({
      method,
      url,
      headers: headersFor(opts.namespace),
      ...(opts.body !== undefined ? { payload: opts.body as object } : {}),
    })
    return { status: res.statusCode, headers: res.headers, raw: res.rawPayload, url, method }
  }

  function throwFromResponse(res: RawResponse): never {
    const retryAfter = headerString(res.headers['retry-after'])
    let parsed: unknown
    try {
      parsed = JSON.parse(res.raw.toString('utf8'))
    } catch {
      parsed = undefined
    }
    const env = ErrorEnvelope.safeParse(parsed)
    if (env.success) {
      throw new ToolError(errorTextFromEnvelope(env.data, retryAfter), env.data.error.code)
    }
    const snippet = res.raw.toString('utf8').slice(0, 200)
    throw new ToolError(`INTERNAL: HTTP ${res.status} from ${res.method} ${res.url}${snippet ? ` — ${snippet}` : ''}`)
  }

  function parseJson<T>(res: RawResponse, schema: Parser<T>): T {
    let json: unknown
    try {
      json = JSON.parse(res.raw.toString('utf8'))
    } catch {
      throw new ToolError(`INTERNAL: unexpected non-JSON response from ${res.method} ${res.url}`)
    }
    try {
      return schema.parse(json)
    } catch (err) {
      const detail = err instanceof Error ? err.message.slice(0, 300) : String(err)
      throw new ToolError(`INTERNAL: response from ${res.method} ${res.url} did not match the shared contract — ${detail}`)
    }
  }

  return {
    async getJson<T>(path: string, query: QueryInput | undefined, schema: Parser<T>, namespace?: string): Promise<T> {
      const res = await send('GET', path, { query, namespace })
      if (res.status >= 400) throwFromResponse(res)
      return parseJson(res, schema)
    },
    async requestJson<T>(
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
      path: string,
      opts: { query?: QueryInput; body?: unknown; schema: Parser<T>; namespace?: string },
    ): Promise<T> {
      const res = await send(method, path, opts)
      if (res.status >= 400) throwFromResponse(res)
      return parseJson(res, opts.schema)
    },
    async getRaw(path: string, namespace?: string): Promise<{ bytes: Buffer; contentType: string | null }> {
      const res = await send('GET', path, { namespace })
      if (res.status >= 400) throwFromResponse(res)
      return { bytes: res.raw, contentType: headerString(res.headers['content-type']) ?? null }
    },
  }
}

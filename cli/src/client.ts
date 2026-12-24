// Minimal REST client for the MailCollect API (/api/v1). Validates 2xx
// responses with the zod contracts re-exported by @mailcollect/shared and
// maps error envelopes + transport failures onto CliError exit codes.
import { ErrorEnvelope, FolderListResponse, FolderWithCount, z } from '@mailcollect/shared'
import { ApiError, CliError, EXIT, NetworkError } from './exit.js'

const DEFAULT_FETCH_TIMEOUT_MS = 15_000

// GET /folders response shapes. The REAL backend wraps folders in a
// {items:[Folder…]} envelope (backend/src/api/routes/folders.ts) and adds a
// per-folder `count` — both live in shared as FolderListResponse /
// FolderWithCount (FolderItem is kept as the cli-side name for them). The
// envelope is the contract; the bare array is a tolerant fallback, anything
// else is still a contract violation (exit 1).
export const FolderItem = FolderWithCount
export type FolderItem = z.infer<typeof FolderItem>
const FolderListEnvelope = FolderListResponse
const FolderListBare = z.array(FolderItem)

export type Query = Record<string, string | number | boolean | undefined | null>

/** Accepts 'host:port', 'http://host' or '.../api/v1' and normalizes to a v1 base. */
export function normalizeBaseUrl(raw: string): string {
  let s = raw.trim()
  if (s === '') throw new CliError(EXIT.USAGE, 'Empty base URL')
  if (!/^https?:\/\//i.test(s)) s = `http://${s}`
  s = s.replace(/\/+$/, '')
  let parsed: URL
  try {
    parsed = new URL(s)
  } catch {
    throw new CliError(EXIT.USAGE, `Invalid base URL: ${raw}`)
  }
  if (!/\/api\/v\d+$/.test(parsed.pathname)) parsed.pathname = `${parsed.pathname.replace(/\/+$/, '')}/api/v1`
  return parsed.toString().replace(/\/+$/, '')
}

export class Client {
  constructor(
    readonly baseUrl: string,
    readonly token?: string,
    /** Extra request headers (e.g. X-MailCollect-Namespace from --namespace). */
    readonly extraHeaders: Record<string, string> = {},
  ) {}

  private url(path: string, query?: Query): string {
    const u = new URL(this.baseUrl + path)
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, String(v))
    }
    return u.toString()
  }

  private headers(withBody = false): Record<string, string> {
    const h: Record<string, string> = { ...this.extraHeaders, accept: 'application/json' }
    if (this.token) h.authorization = `Bearer ${this.token}`
    if (withBody) h['content-type'] = 'application/json'
    return h
  }

  private async send(
    method: string,
    path: string,
    opts: { query?: Query; body?: unknown; timeoutMs?: number } = {},
  ): Promise<Response> {
    let res: Response
    try {
      res = await fetch(this.url(path, opts.query), {
        method,
        headers: this.headers(opts.body !== undefined),
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(opts.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS),
      })
    } catch (err) {
      throw new NetworkError(err instanceof Error ? err.message : String(err))
    }
    if (res.ok) return res
    // Non-2xx: surface the shared ErrorEnvelope (code + message); tolerate
    // non-conforming bodies with a synthetic HTTP_<status> code.
    let code = `HTTP_${res.status}`
    let message = `HTTP ${res.status} from ${method} ${path}`
    let details: unknown
    try {
      const env = ErrorEnvelope.safeParse(await res.json())
      if (env.success) {
        code = env.data.error.code
        message = env.data.error.message
        details = env.data.error.details
      }
    } catch {
      /* non-JSON error body — keep the synthetic envelope */
    }
    throw new ApiError(code, message, res.status, details)
  }

  /** GET returning validated JSON (or undefined for 204). */
  async get<T>(path: string, schema: z.ZodType<T>, query?: Query): Promise<T> {
    const res = await this.send('GET', path, { query })
    if (res.status === 204) {
      const empty = schema.safeParse(undefined)
      if (!empty.success) throw new CliError(EXIT.API, `Server returned 204 where a ${path} payload was expected`)
      return empty.data
    }
    let body: unknown
    try {
      body = await res.json()
    } catch {
      throw new CliError(EXIT.API, `Server returned non-JSON for GET ${path}`)
    }
    return Client.parseWith(schema, body, `GET ${path}`)
  }

  /** GET without a fixed contract (admin passthrough output). */
  async getRawJson(path: string, query?: Query): Promise<unknown> {
    const res = await this.send('GET', path, { query })
    if (res.status === 204) return undefined
    try {
      return await res.json()
    } catch {
      throw new CliError(EXIT.API, `Server returned non-JSON for GET ${path}`)
    }
  }

  async getBytes(path: string): Promise<Buffer> {
    const res = await this.send('GET', path, {})
    return Buffer.from(await res.arrayBuffer())
  }

  async postJson(path: string, body: unknown): Promise<unknown> {
    const res = await this.send('POST', path, { body })
    if (res.status === 204) return undefined
    try {
      return await res.json()
    } catch {
      throw new CliError(EXIT.API, `Server returned non-JSON for POST ${path}`)
    }
  }

  async patchJson(path: string, body: unknown): Promise<unknown> {
    const res = await this.send('PATCH', path, { body })
    if (res.status === 204) return undefined
    try {
      return await res.json()
    } catch {
      throw new CliError(EXIT.API, `Server returned non-JSON for PATCH ${path}`)
    }
  }

  async deleteVoid(path: string): Promise<void> {
    await this.send('DELETE', path, {})
  }

  /**
   * GET /folders → Folder[]. Accepts the real backend's {items:[Folder…]}
   * envelope (preferred) and tolerates a legacy bare array; any other shape
   * is a contract violation mapped onto exit 1.
   */
  async listFolders(): Promise<FolderItem[]> {
    const body = await this.getRawJson('/folders')
    const wrapped = FolderListEnvelope.safeParse(body)
    if (wrapped.success) return wrapped.data.items
    const bare = FolderListBare.safeParse(body)
    if (bare.success) return bare.data
    throw new CliError(EXIT.API, 'Server response for GET /folders violates the shared contract: expected an {items:[Folder…]} envelope (or a legacy bare array)')
  }

  /** Guard against a lying server: every 2xx body must match the shared contract. */
  static parseWith<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
    const parsed = schema.safeParse(value)
    if (!parsed.success) {
      const issues = JSON.stringify(parsed.error.issues.slice(0, 3))
      throw new CliError(EXIT.API, `Server response for ${what} violates the shared contract: ${issues}`)
    }
    return parsed.data
  }
}

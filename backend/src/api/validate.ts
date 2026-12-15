// zod validation glue: every input (body/query/params) is parsed with the
// shared schemas; failures raise ApiError(VALIDATION) with issue details.
// Query strings arrive as strings from Fastify, so numeric/boolean fields are
// coerced before the schema runs (ListQuery.starred/limit come as 'true'/'50').
import type { z } from '@mailcollect/shared'
import { ApiError } from './errors.js'

export function parseInput<T extends z.ZodTypeAny>(
  schema: T,
  data: unknown,
  label: string,
): z.infer<T> {
  const parsed = schema.safeParse(data)
  if (!parsed.success) {
    // 422 Unprocessable Entity — the harness contract suite (harness/api/run.mjs)
    // pins VALIDATION to 422; the HTTP mapping is fixed at that value.
    throw new ApiError(422, 'VALIDATION', `invalid ${label}`, {
      issues: parsed.error.issues.map((i) => ({
        path: i.path.map(String).join('.') || '(root)',
        message: i.message,
      })),
    })
  }
  return parsed.data
}

export type RawQuery = Record<string, string | string[] | undefined>

/** Convert query-string values into the shapes the shared zod schemas expect. */
export function coerceQuery(
  raw: RawQuery,
  opts: { numbers?: string[]; booleans?: string[] } = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    const v = Array.isArray(value) ? value[0] : value
    if (v === undefined) continue
    if (opts.numbers?.includes(key) && v.trim() !== '') {
      const n = Number(v)
      if (Number.isFinite(n)) {
        out[key] = n
        continue
      }
    }
    if (opts.booleans?.includes(key)) {
      if (v === 'true') {
        out[key] = true
        continue
      }
      if (v === 'false') {
        out[key] = false
        continue
      }
    }
    out[key] = v
  }
  return out
}

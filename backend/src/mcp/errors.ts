// Tool-error text for the MCP layer. Data-path failures are returned as MCP
// tool errors (`{ isError: true, content: [...] }`) — the model reads the text
// and recovers — never as JSON-RPC protocol errors.
import type { ErrorEnvelope } from '@mailcollect/shared'

/** Error whose message is safe and useful to show the model as a tool error. */
export class ToolError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message)
    this.name = 'ToolError'
  }
}

function clip(text: string, max = 600): string {
  return text.length > max ? `${text.slice(0, max)}…[truncated]` : text
}

/**
 * API error envelope → tool-error text. The API `code` and `message` always
 * survive; auth failures add a recovery hint, RATE_LIMITED carries the
 * Retry-After value, VALIDATION appends the zod issues. 404 messages are passed
 * through verbatim (invisible / cross-namespace / missing stay indistinguishable).
 */
export function errorTextFromEnvelope(env: ErrorEnvelope, retryAfter?: string): string {
  const { code, message, details } = env.error
  const detail = details === undefined ? '' : ` — details: ${clip(JSON.stringify(details))}`
  switch (code) {
    case 'AUTH_REQUIRED':
      return `${code}: ${message} — send a personal API token in the Authorization header (mint one with \`mailcollect tokens create\`)${detail}`
    case 'AUTH_INVALID':
    case 'AUTH_TOKEN_EXPIRED':
      return `${code}: ${message} — check the token in the Authorization header (mint a fresh one with \`mailcollect tokens create\`)${detail}`
    case 'RATE_LIMITED':
      return `${code}: ${message}${retryAfter ? ` — retry after ${retryAfter}s` : ''}${detail}`
    default:
      return `${code}: ${message}${detail}`
  }
}

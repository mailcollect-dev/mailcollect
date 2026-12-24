// MCP endpoint configuration — module-local process.env reads, following the
// analysis / POP3 wave pattern: `AppEnv` is the frozen contracts seam and is
// not extended for per-module flags. `MCP_ENABLED` turns the endpoint on (the
// route is not registered at all when off); `MCP_ALLOW_WRITE` registers the
// state-changing tools.

export interface McpConfig {
  enabled: boolean
  allowWrite: boolean
}

const TRUTHY = new Set(['1', 'true', 'yes', 'on'])

/** Booleanish env flag, same accepted values as SMTP_AUTH / MC_TRUST_PROXY. */
export function envFlag(raw: string | undefined): boolean {
  return TRUTHY.has((raw ?? '').trim().toLowerCase())
}

export function mcpConfigFromEnv(env: Record<string, string | undefined> = process.env): McpConfig {
  return { enabled: envFlag(env.MCP_ENABLED), allowWrite: envFlag(env.MCP_ALLOW_WRITE) }
}

// Payload caps are code constants in v1 (deliberately not env-configurable).

/** Default and hard ceiling for a single body / raw / attachment-text field (characters). */
export const MAX_CHARS_DEFAULT = 20_000
export const MAX_CHARS_CAP = 200_000

/** Largest attachment (bytes) returned to the model as a content block. */
export const MAX_ATTACHMENT_BYTES = 1_048_576

/** wait_for_message bounds (seconds). 120 s stays under Node's default 300 s requestTimeout. */
export const WAIT_DEFAULT_SECONDS = 30
export const WAIT_MAX_SECONDS = 120
/** Wake-up fallback tick while waiting (ms). */
export const WAIT_TICK_MS = 1_000

/** Default page size for list/search (the API defaults to 50; MCP fits less context). */
export const LIST_DEFAULT_LIMIT = 20

/** Template groups: message ids listed per group. */
export const TEMPLATE_MESSAGE_IDS_CAP = 50

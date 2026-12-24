// Raw rule editor helpers (post-v1 "Raw JSON / YAML view & edit"): convert a
// visibility rule to/from a YAML string that also accepts JSON input.
import { parse, stringify } from 'yaml'

export interface RawRuleInput {
  kind: string
  targets: unknown[]
  match: unknown
  enabled?: boolean
}

/** Serialize the editable rule fields as YAML (human-friendly, JSON-compatible). */
export function ruleToRaw(rule: RawRuleInput): string {
  return stringify({
    kind: rule.kind,
    targets: rule.targets ?? [],
    match: rule.match ?? null,
    enabled: rule.enabled ?? true,
  }, { lineWidth: 0 })
}

/** Parse YAML or JSON text into an unknown object; throws Error on syntax errors. */
export function ruleFromRaw(text: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = parse(text)
  } catch (err) {
    throw new Error(`Invalid YAML/JSON: ${(err as Error).message}`)
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Rule document must be a mapping with kind, targets, match and enabled')
  }
  return parsed as Record<string, unknown>
}

/** Extract the request body fields from a parsed raw document (throws on missing). */
export function rawRuleBody(parsed: Record<string, unknown>): {
  kind: 'allow' | 'deny'
  targets: Array<Record<string, unknown>>
  match: Record<string, unknown>
  enabled: boolean
} {
  const kind = parsed.kind
  if (kind !== 'allow' && kind !== 'deny') throw new Error('kind must be "allow" or "deny"')
  if (!Array.isArray(parsed.targets)) throw new Error('targets must be a list')
  const targets = parsed.targets as Array<Record<string, unknown>>
  const match = parsed.match
  if (match === null || typeof match !== 'object' || Array.isArray(match)) {
    throw new Error('match must be a condition group object')
  }
  for (const t of targets) {
    if (t === null || typeof t !== 'object' || typeof t.kind !== 'string') {
      throw new Error('each target must be an object with a kind')
    }
  }
  return { kind, targets, match: match as Record<string, unknown>, enabled: parsed.enabled !== false }
}

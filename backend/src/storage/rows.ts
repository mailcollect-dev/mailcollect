// Row decoding helpers. node:sqlite yields numbers for booleans, node-postgres yields
// real booleans and parsed jsonb — every store normalises through these.
import { parseJsonColumn } from './visibility.js'

export type Row = Record<string, unknown>

export function toBool(value: unknown): boolean {
  return value === true || value === 1 || value === '1'
}

export function toInt(value: unknown, fallback = 0): number {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.trunc(value) : fallback
  if (typeof value === 'bigint') return Number(value)
  const n = Number(value)
  return Number.isFinite(n) ? Math.trunc(n) : fallback
}

export function toStr(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback
  return String(value)
}

export function toStrOrNull(value: unknown): string | null {
  if (value === null || value === undefined) return null
  return String(value)
}

export function toStrArray(value: unknown): string[] {
  const parsed = parseJsonColumn(value)
  if (!Array.isArray(parsed)) return []
  return parsed.map((v) => (v === null || v === undefined ? '' : String(v)))
}

export function toRecord(value: unknown): Record<string, string> {
  const parsed = parseJsonColumn(value)
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    out[k] = v === null || v === undefined ? '' : String(v)
  }
  return out
}

// Message comparison helpers (post-v1 "Email Diff / Compare"): LCS diff over
// lines and words. Pure, bounded (very large inputs fall back to a coarse
// same/changed comparison) so the compare page never freezes the browser.

export type DiffOp = { type: 'same' | 'del' | 'add'; text: string }

const MAX_DP = 600

function lcsOps(a: string[], b: string[]): DiffOp[] {
  const n = a.length
  const m = b.length
  if (n === 0) return b.map(text => ({ type: 'add' as const, text }))
  if (m === 0) return a.map(text => ({ type: 'del' as const, text }))
  if (n * m > MAX_DP * MAX_DP) {
    // Bounded fallback: mark the whole left/right as changed.
    return [
      ...a.map(text => ({ type: 'del' as const, text })),
      ...b.map(text => ({ type: 'add' as const, text })),
    ]
  }
  const dp: Uint16Array[] = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j]
        ? (dp[i + 1]![j + 1]! + 1)
        : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!)
    }
  }
  const ops: DiffOp[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: 'same', text: a[i]! })
      i++
      j++
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      ops.push({ type: 'del', text: a[i]! })
      i++
    } else {
      ops.push({ type: 'add', text: b[j]! })
      j++
    }
  }
  while (i < n) { ops.push({ type: 'del', text: a[i]! }); i++ }
  while (j < m) { ops.push({ type: 'add', text: b[j]! }); j++ }
  return ops
}

/** Normalize CRLF so line diffs stay meaningful across transports. */
export function normalizeText(text: string): string {
  return (text ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
}

/** Line-level diff of two texts. */
export function diffLines(a: string, b: string): DiffOp[] {
  const na = normalizeText(a)
  const nb = normalizeText(b)
  const left = na === '' ? [] : na.split('\n')
  const right = nb === '' ? [] : nb.split('\n')
  return lcsOps(left, right)
}

/** Word-level diff of one line/pair of strings (split on whitespace runs). */
export function diffWords(a: string, b: string): DiffOp[] {
  const left = normalizeText(a).trim().split(/(\s+)/).filter(t => t.length > 0)
  const right = normalizeText(b).trim().split(/(\s+)/).filter(t => t.length > 0)
  return lcsOps(left, right)
}

export function diffStats(ops: DiffOp[]): { added: number; removed: number; same: number } {
  let added = 0
  let removed = 0
  let same = 0
  for (const op of ops) {
    if (op.type === 'add') added++
    else if (op.type === 'del') removed++
    else same++
  }
  return { added, removed, same }
}

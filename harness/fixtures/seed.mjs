// Deterministic fixture clock + seeded RNG (ARCHITECTURE §4: SEED=42,
// fixed clock 2026-01-01T00:00:00Z). All fixture data flows through this.

export const SEED = 42
export const CLOCK_ISO = '2026-01-01T00:00:00Z'
export const CLOCK_MS = Date.parse(CLOCK_ISO)

/** mulberry32 — tiny deterministic PRNG; same sequence on every platform. */
export function rng(seed = SEED) {
  let a = seed >>> 0
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** ISO-8601 UTC timestamp `seconds` before the fixed clock. */
export function at(secondsBeforeClock) {
  return new Date(CLOCK_MS - secondsBeforeClock * 1000).toISOString()
}

/** Deterministic integer in [0, max) from a seeded rng draw. */
export function pick(rand, max) {
  return Math.floor(rand() * max)
}

// In-process wait primitive for wait_for_message: resolves with the first
// truthy lookup() result, woken immediately by bus `message_ingested` events
// and re-checked on a fallback tick until the deadline. No HTTP polling.
import type { InProcessEventBus } from '../core/index.js'

export interface WaitForMatchOptions<T> {
  bus: Pick<InProcessEventBus, 'on' | 'off'>
  signal?: AbortSignal
  deadlineMs: number
  lookup: () => Promise<T | undefined>
  tickMs?: number
  onTick?: (message: string) => void | Promise<void>
}

export function waitForMatch<T>(opts: WaitForMatchOptions<T>): Promise<T | undefined> {
  const { bus, signal, deadlineMs, lookup } = opts
  const tickMs = opts.tickMs ?? 1_000
  return new Promise<T | undefined>((resolve, reject) => {
    let settled = false
    let checking = false
    let dirty = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const cleanup = (): void => {
      bus.off('message_ingested', onIngest)
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
    const settle = (value: T | undefined, err?: unknown): void => {
      if (settled) return
      settled = true
      cleanup()
      if (err !== undefined) reject(err instanceof Error ? err : new Error(String(err)))
      else resolve(value)
    }
    const check = async (): Promise<void> => {
      if (settled) return
      // A wake that lands while a lookup is in flight must not be lost: remember
      // it and re-check as soon as the current lookup settles.
      if (checking) {
        dirty = true
        return
      }
      checking = true
      try {
        const hit = await lookup()
        if (hit !== undefined) {
          settle(hit)
          return
        }
        if (Date.now() >= deadlineMs) settle(undefined)
      } catch (err) {
        settle(undefined, err)
      } finally {
        checking = false
        if (dirty && !settled) {
          dirty = false
          queueMicrotask(() => {
            void check()
          })
        }
      }
    }
    const onIngest = (): void => {
      void check()
    }
    const onAbort = (): void => {
      settle(undefined)
    }
    const tick = async (): Promise<void> => {
      if (settled) return
      await check()
      if (settled) return
      const remaining = deadlineMs - Date.now()
      if (remaining <= 0) {
        settle(undefined)
        return
      }
      try {
        await opts.onTick?.(`waiting for a matching message (${Math.ceil(remaining / 1000)}s remaining)`)
      } catch {
        /* progress is best-effort */
      }
      if (settled) return
      timer = setTimeout(() => {
        void tick()
      }, Math.min(tickMs, Math.max(1, remaining)))
    }

    bus.on('message_ingested', onIngest)
    if (signal) {
      if (signal.aborted) {
        settle(undefined)
        return
      }
      signal.addEventListener('abort', onAbort, { once: true })
    }
    void tick()
  })
}

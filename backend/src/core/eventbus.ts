// In-process typed pub/sub implementing the contracts.ts EventBus seam.
// Fault isolation per ARCHITECTURE §6: a throwing or rejecting subscriber is
// logged and never breaks emit() nor the other subscribers. Handlers may be
// sync or async; async completions are tracked so tests/jobs can `flush()`.
import type { BusEvents, EventBus } from '../contracts.js'

// Minimal structural logger — pino instances satisfy this signature.
export interface CoreLogger {
  warn(obj: unknown, msg?: string): void
}

const consoleLogger: CoreLogger = {
  warn: (obj, msg) => console.warn(msg ?? '[eventbus]', obj),
}

type AnyHandler = (payload: never) => void | Promise<void>

export class InProcessEventBus implements EventBus {
  private readonly handlers = new Map<keyof BusEvents, Set<AnyHandler>>()
  private readonly inflight = new Set<Promise<unknown>>()
  private readonly logger: CoreLogger

  constructor(logger: CoreLogger = consoleLogger) {
    this.logger = logger
  }

  on<K extends keyof BusEvents>(event: K, handler: (p: BusEvents[K]) => void | Promise<void>): void {
    let set = this.handlers.get(event)
    if (!set) {
      set = new Set()
      this.handlers.set(event, set)
    }
    set.add(handler as AnyHandler)
  }

  /** Remove a previously registered handler; returns whether one was removed. */
  off<K extends keyof BusEvents>(event: K, handler: (p: BusEvents[K]) => void | Promise<void>): boolean {
    const set = this.handlers.get(event)
    if (!set) return false
    return set.delete(handler as AnyHandler)
  }

  /** Drop all subscribers (test teardown / supervisor restart). */
  clear(): void {
    this.handlers.clear()
  }

  listenerCount(event: keyof BusEvents): number {
    return this.handlers.get(event)?.size ?? 0
  }

  emit<K extends keyof BusEvents>(event: K, payload: BusEvents[K]): void {
    const set = this.handlers.get(event)
    if (!set || set.size === 0) return
    // Snapshot: a handler may on()/off() during dispatch without corrupting the loop.
    for (const handler of Array.from(set)) {
      try {
        const result = (handler as (p: BusEvents[K]) => void | Promise<void>)(payload)
        if (result instanceof Promise) {
          const tracked = result.catch((err: unknown) => {
            this.logger.warn({ event, err: err instanceof Error ? err.message : String(err) }, 'event handler rejected')
          })
          this.inflight.add(tracked)
          void tracked.then(() => {
            this.inflight.delete(tracked)
          })
        }
      } catch (err) {
        this.logger.warn({ event, err: err instanceof Error ? err.message : String(err) }, 'event handler threw')
      }
    }
  }

  /** Await every async handler completion started so far, including nested emits. */
  async flush(): Promise<void> {
    while (this.inflight.size > 0) {
      await Promise.allSettled(Array.from(this.inflight))
    }
  }
}

export function createEventBus(logger: CoreLogger = consoleLogger): InProcessEventBus {
  return new InProcessEventBus(logger)
}

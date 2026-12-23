// RetentionWorker — the purge job of PROJECT_NOTES (Message Retention).
//
// Policy lives in admin settings under RETENTION_SETTING_KEY (written by
// PATCH /admin/settings as the shared RetentionPolicy: ttlSeconds / maxCount /
// maxSizeBytes; null/absent = keep forever). Every tick — and on every
// runNow() — the worker evicts oldest-first until all configured caps are
// satisfied:
//   age    -> messages.idsOlderThan(now - ttlSeconds)
//   count  -> messages.idsBeyondCount(maxCount)
//   size   -> messages.idsBeyondSize(maxSizeBytes)
//
// HARD delete = storage row + every on-disk file + all per-user state:
//   messages.hardDeleteMessage(id) drops the row and returns the raw +
//   attachment paths; FK ON DELETE CASCADE (migrations/0001_init.sql,
//   pragma foreign_keys=on) drops message_state / message_folders /
//   attachments / message_search rows; files.release(paths) decrements the
//   content-addressed refcounts and unlinks at zero. Storage already provides
//   every helper — nothing here edits storage, and replayed/duplicate content
//   survives until its last referencing message is purged.
import { RetentionPolicy, type z } from '@mailcollect/shared'
import { RETENTION_SETTING_KEY } from '../api/index.js'
import type { StorageHandles } from '../storage/index.js'

export interface JobsLogger {
  info(obj?: unknown, msg?: string): void
  warn(obj?: unknown, msg?: string): void
  error(obj?: unknown, msg?: string): void
}

export interface RetentionWorkerOptions {
  storage: Pick<StorageHandles, 'messages' | 'files' | 'admin'>
  logger?: JobsLogger
  /** Tick interval; default: env JOBS_INTERVAL_MS, else 60_000. */
  intervalMs?: number
  /** Age sweep page size per round (idsOlderThan limit). */
  batchLimit?: number
  /** Safety cap on rounds per runNow so a pathological store can't spin. */
  maxRounds?: number
  /** Env-var fallback policy (RETENTION_TTL_SECONDS / RETENTION_MAX_COUNT /
   *  RETENTION_MAX_SIZE_BYTES); default: retentionPolicyFromEnv(). Admin
   *  settings win when set; the env fallback only fills the "no policy saved"
   *  case (PROJECT_NOTES: "Configurable TTL via env variable / config"). */
  envPolicy?: z.infer<typeof RetentionPolicy> | null
}

/** Build a RetentionPolicy from RETENTION_* env vars; null when none are set. */
export function retentionPolicyFromEnv(env: Record<string, string | undefined> = process.env): z.infer<typeof RetentionPolicy> | null {
  const positive = (raw: string | undefined): number | null => {
    if (!raw) return null
    const n = Number(raw)
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : null
  }
  const ttlSeconds = positive(env.RETENTION_TTL_SECONDS)
  const maxCount = positive(env.RETENTION_MAX_COUNT)
  const maxSizeBytes = positive(env.RETENTION_MAX_SIZE_BYTES)
  if (ttlSeconds === null && maxCount === null && maxSizeBytes === null) return null
  return { ttlSeconds, maxCount, maxSizeBytes }
}

export interface RetentionReport {
  policy: z.infer<typeof RetentionPolicy> | null
  byAge: number
  byCount: number
  bySize: number
  filesRemoved: string[]
}

export const DEFAULT_JOBS_INTERVAL_MS = 60_000

export function jobsIntervalMsFromEnv(env: Record<string, string | undefined> = process.env): number {
  const raw = env.JOBS_INTERVAL_MS
  if (!raw) return DEFAULT_JOBS_INTERVAL_MS
  const n = Number(raw)
  return Number.isFinite(n) && n >= 1000 ? n : DEFAULT_JOBS_INTERVAL_MS
}

export class RetentionWorker {
  private readonly opts: RetentionWorkerOptions
  private readonly intervalMs: number
  private readonly envPolicy: z.infer<typeof RetentionPolicy> | null
  private timer: ReturnType<typeof setInterval> | null = null
  private running: Promise<RetentionReport> | null = null

  constructor(opts: RetentionWorkerOptions) {
    this.opts = opts
    this.intervalMs = opts.intervalMs ?? jobsIntervalMsFromEnv()
    this.envPolicy = opts.envPolicy !== undefined ? opts.envPolicy : retentionPolicyFromEnv()
  }

  /** Start the periodic tick (timer unref'd: it never holds the process open). */
  start(): void {
    if (this.timer) return
    this.timer = setInterval(() => {
      this.runNow().catch((err: unknown) => {
        this.opts.logger?.error({ err: String(err) }, 'retention tick failed')
      })
    }, this.intervalMs)
    this.timer.unref?.()
  }

  /** Stop the tick and await the in-flight sweep, if any. */
  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
    if (this.running) await this.running.catch(() => undefined)
  }

  /** One purge pass (the periodic tick calls this; tests call it directly). */
  runNow(): Promise<RetentionReport> {
    this.running ??= this.purge().finally(() => {
      this.running = null
    })
    return this.running
  }

  private async purge(): Promise<RetentionReport> {
    const { storage, logger } = this.opts
    const rawPolicy = await storage.admin.getSetting(RETENTION_SETTING_KEY, null)
    const parsed = RetentionPolicy.safeParse(rawPolicy ?? null)
    let policy: z.infer<typeof RetentionPolicy> | null = null
    if (rawPolicy && parsed.success) {
      policy = parsed.data
    } else {
      if (rawPolicy && !parsed.success) {
        logger?.warn({ issues: parsed.error.issues }, 'retention policy malformed, falling back to env/default')
      }
      // No admin-saved policy: honor RETENTION_* env fallback when present.
      policy = this.envPolicy
    }
    if (!policy) {
      return { policy: null, byAge: 0, byCount: 0, bySize: 0, filesRemoved: [] }
    }
    const batchLimit = this.opts.batchLimit ?? 500
    const maxRounds = this.opts.maxRounds ?? 50
    const report: RetentionReport = { policy, byAge: 0, byCount: 0, bySize: 0, filesRemoved: [] }

    // Age cap: sweep repeatedly (idsOlderThan is already oldest-first).
    if (policy.ttlSeconds) {
      const cutoff = new Date(Date.now() - policy.ttlSeconds * 1000).toISOString()
      for (let round = 0; round < maxRounds; round++) {
        const ids = await storage.messages.idsOlderThan(cutoff, batchLimit)
        if (ids.length === 0) break
        report.filesRemoved.push(...(await this.purgeIds(ids)))
        report.byAge += ids.length
        if (ids.length < batchLimit) break
      }
    }

    // Count cap: idsBeyondCount returns every doomed id (newest kept).
    if (policy.maxCount) {
      const ids = await storage.messages.idsBeyondCount(policy.maxCount)
      report.filesRemoved.push(...(await this.purgeIds(ids)))
      report.byCount += ids.length
    }

    // Size cap: idsBeyondSize walks newest-first and evicts past the budget.
    if (policy.maxSizeBytes) {
      const ids = await storage.messages.idsBeyondSize(policy.maxSizeBytes)
      report.filesRemoved.push(...(await this.purgeIds(ids)))
      report.bySize += ids.length
    }

    const total = report.byAge + report.byCount + report.bySize
    if (total > 0) {
      logger?.info(
        { purged: total, byAge: report.byAge, byCount: report.byCount, bySize: report.bySize, files: report.filesRemoved.length },
        'retention purge complete',
      )
    }
    return report
  }

  /** Hard delete: DB row (+ cascaded per-user state rows) then file refs. */
  private async purgeIds(ids: string[]): Promise<string[]> {
    const removed: string[] = []
    for (const id of ids) {
      try {
        const { paths } = await this.opts.storage.messages.hardDeleteMessage(id)
        removed.push(...(await this.opts.storage.files.release(paths)))
      } catch (err) {
        this.opts.logger?.error({ id, err: String(err) }, 'retention hard delete failed')
      }
    }
    return removed
  }
}

/** Standalone one-shot purge (CLI / ops entry point; no timer involved). */
export function runRetentionNow(
  storage: Pick<StorageHandles, 'messages' | 'files' | 'admin'>,
  logger?: JobsLogger,
): Promise<RetentionReport> {
  return new RetentionWorker({ storage, logger }).runNow()
}

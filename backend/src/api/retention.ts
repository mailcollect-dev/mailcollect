// Retention-trigger seam (L3 backlog) — mirrors releaser.ts: the admin *route*
// (POST /api/v1/admin/retention/run) is api-owned; the *worker* is jobs-owned
// and injected at build time. startBackend passes its RetentionWorker; a bare
// buildApp (tests, harness) without the dep leaves the slot empty and the
// route answers 501. RetentionReport is imported type-only so no runtime
// api <-> jobs cycle is introduced (jobs/retention.ts already imports from
// api/index.js for RETENTION_SETTING_KEY).
import type { RetentionReport } from '../jobs/retention.js'

export interface RetentionRunner {
  /** One purge pass; returns the per-cap counts + the applied policy snapshot. */
  runNow(): Promise<RetentionReport>
}

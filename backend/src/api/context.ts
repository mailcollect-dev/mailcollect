// Shared wiring context passed to every route module.
import type { AppEnv, StoredMessageMeta } from '../contracts.js'
import type { StorageHandles } from '../storage/index.js'
import type { InProcessEventBus, DefaultRulesEngine } from '../core/index.js'
import type { WsHub } from './hub.js'
import type { Releaser } from './releaser.js'
import type { RetentionRunner } from './retention.js'
import type { ApiMetrics } from './metrics.js'

export interface ApiContext {
  env: AppEnv
  storage: StorageHandles
  bus: InProcessEventBus
  rules: DefaultRulesEngine
  hub: WsHub
  releaser: Releaser
  /** Jobs worker handle for POST /admin/retention/run; absent -> route 501s. */
  retentionRunner?: RetentionRunner
  /** When set (env METRICS_TOKEN), /metrics requires this bearer or an admin session. */
  metricsToken?: string
  metrics: ApiMetrics
  /** Reload the sync group-membership snapshot (after group CRUD). */
  refreshGroups(): Promise<void>
  groupIdsFor(userId: string): string[]
}

/** ParsedEmail view over an ingest-time StoredMessageMeta (core rules engine input). */
export function emailFromMeta(meta: StoredMessageMeta): {
  from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; headers: Record<string, string>
} {
  return {
    from: meta.from,
    to: meta.to ?? [],
    cc: meta.cc ?? [],
    bcc: meta.bcc ?? [],
    subject: meta.subject ?? '',
    body: meta.bodyText ?? '',
    headers: meta.headers ?? {},
  }
}

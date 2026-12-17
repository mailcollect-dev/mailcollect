// backend/src/api — public entry point of the HTTP/WS surface.
export { buildApp, type ApiBundle, type BuildAppOptions } from './app.js'
export { WsHub, type HubClient, type HubConnection } from './hub.js'
export { UnavailableReleaser, type Releaser } from './releaser.js'
export { type RetentionRunner } from './retention.js'
export { ApiError, envelope, type ApiErrorCode } from './errors.js'
export {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  ACCESS_TTL,
  requireAdmin,
  requireUser,
  viewerOf,
  type ViewerContext,
} from './auth.js'
export { createMetrics, type ApiMetrics } from './metrics.js'
export { runFiltersRetroactive } from './routes/filters.js'
export { RETENTION_SETTING_KEY } from './routes/admin.js'

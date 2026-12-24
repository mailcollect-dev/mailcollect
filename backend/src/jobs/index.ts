// backend/src/jobs — background workers (ARCHITECTURE §2: "webhooks run in
// jobs/ queue; a crashing job cannot reject ingestion").
//
//  * RetentionWorker    — TTL/count/size caps, oldest-first HARD delete
//                         (row + files + per-user state via FK cascade).
//  * WebhookDeliveryWorker — bound-target matching, HMAC-signed at-least-once
//                            POSTs with capped exponential backoff + delivery log.
//  * SmtpRelayReleaser  — the api Releaser seam: replay via the local SMTP
//                         listener, forward via MC_FORWARD_RELAY.
//  * AnalysisWorker     — Mailpit-parity analysis wave: link check, HTML
//                         compat score, optional Rspamd spam score, optional
//                         Chromium screenshots (one JSON row per kind).
export {
  RetentionWorker,
  runRetentionNow,
  jobsIntervalMsFromEnv,
  DEFAULT_JOBS_INTERVAL_MS,
  type RetentionWorkerOptions,
  type RetentionReport,
  type JobsLogger,
} from './retention.js'
export {
  WebhookDeliveryWorker,
  webhookPayload,
  signPayload,
  type WebhookWorkerOptions,
} from './webhooks.js'
export {
  SmtpRelayReleaser,
  parseForwardRelay,
  parseForwardAllowlist,
  type RelayAddress,
  type RelayReleaserOptions,
  type ForwardAllowlist,
} from './relay.js'
export { sendRawMail, dotStuff, SmtpSendError, type SmtpSendOptions } from './smtp-client.js'
export {
  AnalysisWorker,
  analysisRuntimeFromEnv,
  buildAnalysisView,
  runMessageAnalysis,
  type AnalysisLogger,
  type AnalysisRuntime,
  type AnalysisStorage,
} from './analysis.js'
export { runLinkCheck, extractLinks, type LinkCheckOptions } from './linkcheck.js'
export { scoreHtmlCompat } from './compat.js'
export { checkSpam } from './spam.js'
export { captureScreenshots, buildScreenshotHtml, closeScreenshotBrowser, SCREENSHOT_PROFILES } from './screenshots.js'
export { templateSignature, senderDomainOf } from './template.js'
export {
  PushWorker,
  loadVapid,
  pushConfigView,
  criteriaMatches,
  pushPayloadFor,
  type PushLogger,
  type PushPayload,
  type PushSendResult,
  type PushSender,
  type PushWorkerOptions,
  type VapidConfig,
} from './push.js'

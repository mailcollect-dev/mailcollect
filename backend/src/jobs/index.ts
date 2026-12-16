// backend/src/jobs — background workers (ARCHITECTURE §2: "webhooks run in
// jobs/ queue; a crashing job cannot reject ingestion").
//
//  * RetentionWorker    — TTL/count/size caps, oldest-first HARD delete
//                         (row + files + per-user state via FK cascade).
//  * WebhookDeliveryWorker — bound-target matching, HMAC-signed at-least-once
//                            POSTs with capped exponential backoff + delivery log.
//  * SmtpRelayReleaser  — the api Releaser seam: replay via the local SMTP
//                         listener, forward via MC_FORWARD_RELAY.
// Link check / async analysis land here with later milestones (Mailpit Parity).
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
  type RelayAddress,
  type RelayReleaserOptions,
} from './relay.js'
export { sendRawMail, dotStuff, SmtpSendError, type SmtpSendOptions } from './smtp-client.js'

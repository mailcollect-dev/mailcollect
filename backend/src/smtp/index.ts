// SMTP ingestion module entry point (wave-owned: src/smtp/**).
export { SmtpListener, DEFAULT_MAX_RECIPIENTS, type SmtpListenerOptions } from './server.js'
export {
  ingestMessage,
  GENERATED_MESSAGE_ID_DOMAIN,
  type Envelope,
  type IngestDeps,
  type IngestLogger,
} from './ingest.js'

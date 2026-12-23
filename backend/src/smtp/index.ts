// SMTP ingestion module entry point (wave-owned: src/smtp/**).
export { SmtpListener, DEFAULT_MAX_RECIPIENTS, maxRecipientsFromEnv, type SmtpListenerOptions } from './server.js'
export { parseChaosConfig, chaosHits, type ChaosConfig } from './chaos.js'
export {
  ingestMessage,
  GENERATED_MESSAGE_ID_DOMAIN,
  type Envelope,
  type IngestDeps,
  type IngestLogger,
} from './ingest.js'
export {
  parseHeaderBlock,
  firstHeader,
  allHeaders,
  headerRecordFromFields,
  decodeEncodedWords,
  salvageMeta,
  type HeaderField,
} from './headers.js'

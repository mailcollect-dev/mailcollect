// mailcollect backend entry point (owned by the api wave; integrator owns it
// after wave 1). Boot sequence per PROJECT_NOTES/ARCHITECTURE:
//   loadConfig -> openStorage (migrations + zero-config bootstrap, first admin
//   from ADMIN_EMAIL/ADMIN_PASSWORD when none exists) -> in-process bus ->
//   rules engine -> buildApp -> listen. Single process, single container.
//
// Seam for the next wave: startBackend() returns the live bundle plus an
// `onShutdown` hook list — the SMTP listener and job workers register their
// servers and close hooks there; SIGTERM then drains HTTP, extras and storage
// in that order.
import { pino, type Logger } from 'pino'
import type { AppEnv } from './contracts.js'
import { loadConfig, InProcessEventBus, DefaultRulesEngine } from './core/index.js'
import { openStorage, type StorageHandles } from './storage/index.js'
import { buildApp, WsHub, type ApiBundle, type Releaser } from './api/index.js'
import { SmtpListener } from './smtp/index.js'
import { Pop3Listener, readPop3Settings } from './pop3/index.js'
import { ImapListener, readImapSettings } from './imap/index.js'
import {
  RetentionWorker,
  WebhookDeliveryWorker,
  SmtpRelayReleaser,
  parseForwardRelay,
  type RelayAddress,
} from './jobs/index.js'

export interface BackendBundle extends ApiBundle {
  storage: StorageHandles
  logger: Logger
  /** Close in dependency order: HTTP -> extras (smtp/jobs hooks) -> bus -> storage. */
  shutdown(): Promise<void>
  /** Extras (SMTP listener, job workers) push close hooks here. */
  onShutdown: Array<() => Promise<void> | void>
  listen(): Promise<{ host: string; port: number; smtpHost: string; smtpPort: number }>
}

export interface StartBackendOptions {
  env?: AppEnv
  releaser?: Releaser
  logger?: Logger
}

export async function startBackend(options: StartBackendOptions = {}): Promise<BackendBundle> {
  const logger = options.logger ?? pino({ level: process.env.LOG_LEVEL ?? 'info' })
  const env = options.env ?? loadConfig()

  const storage = await openStorage(
    { dbUrl: env.DB_URL, dataDir: env.DATA_DIR },
    {
      logger,
      bootstrap: true,
      adminEmail: env.ADMIN_EMAIL,
      adminPassword: env.ADMIN_PASSWORD,
    },
  )
  logger.info(
    { dialect: storage.dialect, dataDir: env.DATA_DIR, dbUrl: redactDbUrl(env.DB_URL) },
    'storage open (migrations + bootstrap applied)',
  )

  const bus = new InProcessEventBus({ warn: (obj, msg) => logger.warn(obj, msg ?? 'bus') })
  const rules = new DefaultRulesEngine({ logger: { warn: (obj, msg) => logger.warn(obj, msg ?? 'rules') } })
  const hub = new WsHub()

  // jobs wave: the release relay targets the instance's own SMTP listener;
  // the port resolves lazily because listen() may bind port 0.
  const smtpTarget: RelayAddress = { host: env.SMTP_HOST, port: env.SMTP_PORT }
  const releaser: Releaser =
    options.releaser ??
    new SmtpRelayReleaser({
      files: storage.files,
      local: () => smtpTarget,
      forwardRelay: parseForwardRelay(process.env.MC_FORWARD_RELAY),
      logger,
    })

  // L3 backlog: the retention worker is constructed before buildApp so the api
  // can reach its runNow() through the RetentionRunner seam (same injection
  // shape as the Releaser); POST /admin/retention/run triggers the same
  // singleton the periodic tick uses — no second purge can run concurrently
  // (RetentionWorker coalesces overlapping runNow calls).
  const retention = new RetentionWorker({ storage, logger })
  const webhookDeliveries = new WebhookDeliveryWorker({ storage, bus, rules, logger })

  const bundle = await buildApp({ env, storage, bus, rules, hub, releaser, retentionRunner: retention, logger })

  const onShutdown: Array<() => Promise<void> | void> = []
  const httpHost = process.env.HTTP_HOST ?? '127.0.0.1'

  // Job workers start right after storage is open (jobs never block ingest; a
  // crashing worker is contained by the bus / its own try-catch). Their hooks
  // are pushed before the SMTP hook, so shutdown drains SMTP first (in-flight
  // ingests land + emit), then the workers drain, then storage closes.
  retention.start()
  webhookDeliveries.start()
  onShutdown.push(() => retention.stop())
  onShutdown.push(() => webhookDeliveries.stop())

  return {
    ...bundle,
    storage,
    logger,
    onShutdown,
    async listen() {
      const address = await bundle.app.listen({ host: httpHost, port: env.HTTP_PORT })
      logger.info({ address }, 'mailcollect HTTP/WS listening')
      // POP3 listener (pop3 wave, additive): per-user read-only mailbox pull.
      // Its config comes from process.env here (POP3_PORT default 1100,
      // 0 disables; POP3_HOST/POP3_TIMEOUT_MIN/POP3_MAX_CONNECTIONS) because
      // the AppEnv seam is frozen — same fallback the SMTP wave used for
      // SMTP_TLS_*. The close hook is pushed here, after the jobs hooks and
      // before SMTP's, so shutdown drains SMTP first, then POP3, then jobs
      // (onShutdown runs in reverse push order).
      const pop3Settings = readPop3Settings(process.env)
      if (pop3Settings) {
        const pop3 = new Pop3Listener({ ...pop3Settings, storage, logger })
        onShutdown.push(() => pop3.stop())
        try {
          const pop3Address = await pop3.start()
          logger.info(pop3Address, 'mailcollect POP3 listening')
        } catch (err) {
          // A fixed default port (1100) can legitimately be taken (second
          // instance, system service). POP3 is a read-only sidecar: log loudly
          // and keep the catcher up instead of killing the whole boot.
          logger.error({ err: String(err), host: pop3Settings.host, port: pop3Settings.port },
            'POP3 listener failed to start (continuing without POP3; set POP3_PORT to a free port or 0 to disable)')
        }
      } else {
        logger.info('POP3 listener disabled (POP3_PORT=0)')
      }
      // IMAP listener (feat/imap-server, additive): per-user mailbox access for
      // standard mail clients. Config read from process.env here (IMAP_PORT
      // default 1143, 0 disables; optional implicit TLS via IMAP_TLS_PORT +
      // IMAP_TLS_CERT/KEY). Same containment policy as POP3: a listener that
      // cannot bind logs loudly and boots the catcher without it.
      const imapSettings = readImapSettings(process.env)
      if (imapSettings) {
        const imap = new ImapListener({ ...imapSettings, storage, bus, logger })
        onShutdown.push(() => imap.stop())
        try {
          const imapAddress = await imap.start()
          logger.info(imapAddress, 'mailcollect IMAP listening')
        } catch (err) {
          logger.error({ err: String(err), host: imapSettings.host, port: imapSettings.port },
            'IMAP listener failed to start (continuing without IMAP; set IMAP_PORT to a free port or 0 to disable)')
        }
      } else {
        logger.info('IMAP listener disabled (IMAP_PORT=0)')
      }
      // SMTP listener (smtp wave): starts after HTTP and registers its close
      // hook so SIGTERM drains HTTP -> SMTP -> bus -> storage (in-flight
      // ingests land before storage closes).
      const smtp = new SmtpListener({ env, storage, bus, logger })
      onShutdown.push(() => smtp.stop())
      const smtpAddress = await smtp.start()
      // Replay re-enters through the listener that just bound (real port of
      // a port-0 bind rides into the releaser's lazy target).
      smtpTarget.host = smtpAddress.host
      smtpTarget.port = smtpAddress.port
      logger.info(smtpAddress, 'mailcollect SMTP listening')
      return { host: httpHost, port: env.HTTP_PORT, smtpHost: smtpAddress.host, smtpPort: smtpAddress.port }
    },
    async shutdown() {
      logger.info('shutdown: closing HTTP')
      await bundle.app.close()
      for (const hook of onShutdown.reverse()) {
        try {
          await hook()
        } catch (err) {
          logger.warn({ err: String(err) }, 'shutdown hook failed')
        }
      }
      bus.clear()
      logger.info('shutdown: closing storage')
      await storage.close()
    },
  }
}

function redactDbUrl(dbUrl: string): string {
  try {
    const u = new URL(dbUrl)
    if (u.password) u.password = '***'
    if (u.username) u.username = '***'
    return u.toString()
  } catch {
    return dbUrl // sqlite file path — no credentials to redact
  }
}

// Direct execution only (pnpm start / tsx src/index.ts); importing this
// module (tests, harness) has no side effects.
const invokedDirectly =
  process.argv[1] !== undefined &&
  /[/\\]src[/\\]index\.(ts|js|mts|cjs)$/.test(process.argv[1].replaceAll('\\', '/'))

if (invokedDirectly) {
  const backend = await startBackend()
  await backend.listen()

  let closing = false
  const stop = (signal: string): void => {
    if (closing) return
    closing = true
    backend.logger.info({ signal }, 'signal received, draining')
    void backend
      .shutdown()
      .then(() => process.exit(0))
      .catch((err: unknown) => {
        backend.logger.error({ err: String(err) }, 'shutdown failed')
        process.exit(1)
      })
  }
  process.on('SIGTERM', () => stop('SIGTERM'))
  process.on('SIGINT', () => stop('SIGINT'))
}

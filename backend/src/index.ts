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

  const bundle = await buildApp({ env, storage, bus, rules, hub, releaser: options.releaser, logger })

  const onShutdown: Array<() => Promise<void> | void> = []
  const httpHost = process.env.HTTP_HOST ?? '127.0.0.1'

  return {
    ...bundle,
    storage,
    logger,
    onShutdown,
    async listen() {
      const address = await bundle.app.listen({ host: httpHost, port: env.HTTP_PORT })
      logger.info({ address }, 'mailcollect HTTP/WS listening')
      // SMTP listener (smtp wave): starts after HTTP and registers its close
      // hook so SIGTERM drains HTTP -> SMTP -> bus -> storage (in-flight
      // ingests land before storage closes).
      const smtp = new SmtpListener({ env, storage, bus, logger })
      onShutdown.push(() => smtp.stop())
      const smtpAddress = await smtp.start()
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

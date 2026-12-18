// launch-all — PID1 supervisor for the all-in-one MailCollect container
// (Dockerfile.all). Spawns the two processes of the stack and treats the
// container lifetime as theirs:
//   * either process dying  -> SIGTERM the sibling, exit with its code
//   * SIGTERM/SIGINT to PID1 -> forward to both, wait, then exit
// No restart logic on purpose: dev/test convenience container — a crash
// should be loud, and docker's restart policy restarts the whole container.
//
// Signal honesty: backend/src/index.ts installs its own SIGTERM drain
// (HTTP -> SMTP -> workers -> storage); Nitro's server handles SIGTERM too.
// The launcher never SIGKILLs — after GRACE_MS it just exits and lets the
// runtime clean up the process group.
import { spawn } from 'node:child_process'

const GRACE_MS = 8_000

const procs = []
let shuttingDown = false

function start(name, cmd, args, cwd) {
  const p = spawn(cmd, args, { cwd, stdio: 'inherit' })
  procs.push({ name, p })
  p.on('exit', (code, signal) => {
    if (shuttingDown) return
    console.error(`[launch-all] ${name} exited (code=${code} signal=${signal}); stopping container`)
    shutdown(code ?? 1)
  })
  p.on('error', (err) => {
    console.error(`[launch-all] ${name} failed to start:`, err)
    shutdown(1)
  })
  return p
}

function shutdown(code) {
  if (shuttingDown) return
  shuttingDown = true
  for (const { p } of procs) {
    if (p.exitCode === null) p.kill('SIGTERM')
  }
  const t = setTimeout(() => process.exit(code), GRACE_MS)
  t.unref()
  const check = setInterval(() => {
    if (procs.every(({ p }) => p.exitCode !== null)) {
      clearInterval(check)
      process.exit(code)
    }
  }, 100)
  check.unref()
}

process.on('SIGTERM', () => shutdown(0))
process.on('SIGINT', () => shutdown(0))

start(
  'backend',
  process.execPath,
  ['--import', 'tsx', '/app/backend/src/index.ts'],
  '/app/backend',
)
start(
  'ui',
  process.execPath,
  ['/app/ui/.output/server/index.mjs'],
  '/app/ui',
)

console.error('[launch-all] stack started: backend :%s (API/WS/SMTP), ui :%s (web)', process.env.HTTP_PORT ?? 8080, process.env.PORT ?? 3000)

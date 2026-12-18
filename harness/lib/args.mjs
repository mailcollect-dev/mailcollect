// Shared CLI-argument parsing for the harness runners. This exact helper was
// copy-pasted into run-all.mjs, api/run.mjs, api/live-run.mjs,
// api/live-server.mjs, cli/run.mjs and web/run.mjs; it now lives here once.
//   arg('base-url', 'x')  → --base-url value or --base-url=value (default 'x')
//   flag(argv, 'perf')    → presence of --perf

export function makeArg(argv) {
  return (name, dflt) => {
    const eq = argv.find(a => a.startsWith(`--${name}=`))
    if (eq) return eq.slice(name.length + 3)
    const i = argv.indexOf(`--${name}`)
    if (i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--')) return argv[i + 1]
    return dflt
  }
}

export const flag = (argv, name) => argv.includes(`--${name}`)

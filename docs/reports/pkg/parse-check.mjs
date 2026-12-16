// YAML syntax check for CI/compose files (docs/reports/pkg helper).
// Uses `npx js-yaml` so no workspace dependency is needed.
// Usage: node docs/reports/pkg/parse-check.mjs <file.yml> ...
import { execFileSync } from 'node:child_process'
let bad = 0
for (const f of process.argv.slice(2)) {
  try {
    execFileSync('npx', ['-y', 'js-yaml', f], { stdio: 'pipe', shell: true })
    console.log('OK   ' + f)
  } catch (e) {
    bad++
    console.log('FAIL ' + f)
    console.log((e.stderr || e.stdout || e.message).toString())
  }
}
process.exit(bad ? 1 : 0)

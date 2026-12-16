// Critic scratch probe (NOT repo code): why do subcommand opts vanish?
import { buildProgram } from '../../../cli/src/cli.js'

const program = buildProgram()
const msgs = program.commands.find(c => c.name() === 'messages')
const list = msgs.commands.find(c => c.name() === 'list')
console.log('list opts decl:', list.options.map(o => o.long))

// monkey-inspect: what does the action receive?
list.action((...args) => {
  console.log('action argcount:', args.length)
  console.log('typeof arg0:', typeof args[0], Array.isArray(args[0]))
  const last = args[args.length - 1]
  console.log('last is cmd:', typeof last.opts === 'function')
  console.log('arg0 opts:', JSON.stringify(args[0]))
  console.log('last.opts():', JSON.stringify(last.opts()))
  console.log('last.optsWithGlobals():', JSON.stringify(last.optsWithGlobals()))
})
await program.parseAsync(['node', 'cli', '--base-url', 'http://x', 'messages', 'list', '--json', '--limit', '5'])

// Fixture barrel — deterministic generators per ARCHITECTURE §4.
// Only re-exports what harness code actually consumes through the barrel;
// everything else (rng/at/pick, SEED/CLOCK_ISO, the attachment payload
// constants) imports directly from its source module when needed.
export { CLOCK_MS } from './seed.mjs'
export { coreMessages, summaryOf, stripBytes, buildRaw } from './messages.mjs'
export { perfMessages } from './perf.mjs'
export { USERS, GROUPS, TOKENS, RULES, FILTERS, systemFoldersFor, EXTRA_FOLDERS } from './identities.mjs'

// Fixture barrel — deterministic generators per ARCHITECTURE §4.
export { SEED, CLOCK_ISO, CLOCK_MS, rng, at, pick } from './seed.mjs'
export { coreMessages, summaryOf, stripBytes, buildRaw, PNG_1X1, CSV_BYTES, PDF_BYTES } from './messages.mjs'
export { perfMessages } from './perf.mjs'
export { USERS, GROUPS, TOKENS, RULES, FILTERS, systemFoldersFor, EXTRA_FOLDERS } from './identities.mjs'

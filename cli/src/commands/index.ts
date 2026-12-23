// Command-group barrel: cli.ts registers these; the groups themselves live
// one file per domain under commands/ (split from the old 480-line commands.ts).
export { registerMessages, registerSearch } from './messages.js'
export { registerFolders } from './folders.js'
export { registerWait } from './wait.js'
export { registerMessageActions } from './actions.js'
export { registerAuth } from './auth.js'
export { registerCreateAdmin } from './create-admin.js'
export { registerTokens } from './tokens.js'

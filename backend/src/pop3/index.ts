// POP3 module entry point (wave-owned: src/pop3/**).
export {
  Pop3Listener,
  type Pop3ListenerOptions,
  type Pop3Logger,
} from './server.js'
export {
  readPop3Settings,
  DEFAULT_POP3_PORT,
  DEFAULT_POP3_HOST,
  DEFAULT_POP3_TIMEOUT_MIN,
  DEFAULT_POP3_MAX_CONNECTIONS,
  type Pop3Settings,
} from './config.js'
export {
  loadPop3Mailbox,
  Pop3DeletionRegistry,
  type Pop3MailboxEntry,
} from './mailbox.js'

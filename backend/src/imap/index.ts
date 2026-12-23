// IMAP module entry point (feat/imap-server).
export { ImapListener, type ImapListenerOptions, type ImapLogger } from './server.js'
export {
  readImapSettings,
  DEFAULT_IMAP_PORT,
  DEFAULT_IMAP_HOST,
  DEFAULT_IMAP_TLS_PORT,
  DEFAULT_IMAP_TIMEOUT_MIN,
  DEFAULT_IMAP_MAX_CONNECTIONS,
  DEFAULT_IMAP_MAX_MESSAGE_SIZE,
  type ImapSettings,
} from './config.js'
export {
  syncMailbox,
  resolveFolder,
  listMailboxes,
  setSubscribed,
  applyFlagChanges,
  expungeEntries,
  copyMessages,
  moveMessages,
  createMailbox,
  renameMailbox,
  deleteMailbox,
  appendMessage,
  loadDetail,
  flagsOf,
  ensureUidForMessage,
  currentHighestModseq,
  getExpungedSince,
  markVanished,
  isSystemFolder,
  type ExpungeResult,
  type ExpungedUid,
  type ImapEntry,
  type ImapMailboxView,
  type ImapStorage,
} from './mailbox.js'
export { encodeUtf7, decodeUtf7 } from './utf7.js'
export { parseRaw, resolveSection, bodyStructure, envelopeChunks, formatInternalDate, imapQuote } from './mime.js'
export { tokenizeFragment, literalMarker, TokenCursor, type Token } from './parser.js'
// Shared dependency bundle passed to each tool-registration module.
import type { InjectedApi } from '../api.js'
import type { InProcessEventBus } from '../../core/index.js'

export interface ToolEnv {
  /** In-process API client bound to the caller's forwarded credentials. */
  api: InjectedApi
  /** In-process event bus (wakes wait_for_message on message_ingested). */
  bus: InProcessEventBus
  /** Registers the write tools (MCP_ALLOW_WRITE=1). */
  allowWrite: boolean
}

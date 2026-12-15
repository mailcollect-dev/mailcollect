// WebSocket hub (contract: GET /ws -> message_ingested | state_changed | rule_changed).
// crossws is bundled with Nitro; the client falls back to /live/events polling
// when a proxy blocks the upgrade.
import { attachSocket, detachSocket, type LiveSocket } from '../../utils/live'

export default defineWebSocketHandler({
  open(peer) {
    attachSocket(peer as unknown as LiveSocket)
  },
  close(peer) {
    detachSocket(peer as unknown as LiveSocket)
  },
})

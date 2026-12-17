// WebSocket hub (contract: GET /ws -> message_ingested | state_changed | rule_changed).
// crossws is bundled with Nitro; the client falls back to /live/events polling
// when a proxy blocks the upgrade.
import { attachSocket, detachSocket, type LiveSocket } from '../../utils/live'

export default defineWebSocketHandler({
  upgrade() {
    // Proxy mode: the mock hub can never emit backend events, and a socket
    // that opens-then-silences would leave the client stuck in 'ws' mode.
    // Reject the handshake (crossws turns a non-ok Response into a plain
    // HTTP answer on the socket) so the client degrades to the documented
    // /api/v1/live/events polling fallback — which is a normal GET and thus
    // flows through the proxyToBackend guard.
    if (backendBaseUrl()) return new Response(null, { status: 426 })
  },
  open(peer) {
    attachSocket(peer as unknown as LiveSocket)
  },
  close(peer) {
    detachSocket(peer as unknown as LiveSocket)
  },
})

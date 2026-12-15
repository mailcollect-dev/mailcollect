// Prometheus metrics (prom-client). /metrics stays always-on here — the
// harness asserts healthz/metrics; a serving flag can gate exposure later.
import { Counter, Gauge, Registry, collectDefaultMetrics } from 'prom-client'

export interface ApiMetrics {
  registry: Registry
  messagesReceived: Counter
  releases: Counter
  wsConnections: Gauge
  storeBytes: Gauge
}

export function createMetrics(): ApiMetrics {
  const registry = new Registry()
  collectDefaultMetrics({ register: registry })
  const messagesReceived = new Counter({
    name: 'mailcollect_messages_received_total',
    help: 'Messages accepted by the SMTP ingestion pipeline',
    registers: [registry],
  })
  const releases = new Counter({
    name: 'mailcollect_release_attempts_total',
    help: 'Message release attempts (forward/replay)',
    labelNames: ['mode', 'outcome'],
    registers: [registry],
  })
  const wsConnections = new Gauge({
    name: 'mailcollect_ws_connections',
    help: 'Live WebSocket connections',
    registers: [registry],
  })
  const storeBytes = new Gauge({
    name: 'mailcollect_store_bytes',
    help: 'Bytes registered in the file store (raw .eml + attachments)',
    registers: [registry],
  })
  return { registry, messagesReceived, releases, wsConnections, storeBytes }
}

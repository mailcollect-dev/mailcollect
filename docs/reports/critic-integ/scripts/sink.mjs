// Tiny webhook sink: logs every POST with headers to JSONL.
import { createServer } from 'node:http'
import { appendFileSync } from 'node:fs'
const LOG = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/sink.log'
createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c))
  req.on('end', () => {
    appendFileSync(LOG, JSON.stringify({
      at: new Date().toISOString(),
      method: req.method, url: req.url,
      signature: req.headers['x-mailcollect-signature'] ?? null,
      contentType: req.headers['content-type'] ?? null,
      bodyFull: body, bodyLen: body.length,
    }) + '\n')
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end('{"ok":true}')
  })
}).listen(18090, '127.0.0.1', () => console.log('sink on 18090'))

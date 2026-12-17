// Echo test: what does node fetch actually send for the authorization header?
import { createServer } from 'node:http'
const srv = createServer((req, res) => {
  res.end(JSON.stringify(Object.fromEntries(Object.entries(req.headers).filter(([k]) => /auth|cookie|user-agent/i.test(k)))))
})
await new Promise(r => srv.listen(18091, r))
const tok = process.env.MC_TOKEN
const a = await fetch('http://127.0.0.1:18091/x', { headers: { authorization: '***' + tok } })
console.log('node-fetch echo:', await a.text())
srv.close()

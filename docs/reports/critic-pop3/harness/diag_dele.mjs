import { Pop3, login, parseResponse, splitLines } from './lib.mjs'
import fs from 'node:fs'
const setup = JSON.parse(fs.readFileSync(new URL('../results/setup.json', import.meta.url), 'utf8'))
const u = setup.users.alice
const c = new Pop3(1101); await c.connect(); await c.takeQuiet(200, 3000)
await c.cmd(`USER ${u.email}`)
const lp = await c.cmd(`PASS ${u.password}`)
console.log('LOGIN:', lp.bytes.toString().trim())
const p0 = parseResponse((await c.cmd('LIST')).bytes)
console.log('LIST0 first:', p0.first, 'rows:', splitLines(p0.body).length, 'term:', p0.sawTerminator)
console.log('DELE 1:', (await c.cmd('DELE 1')).bytes.toString().trim())
const p1 = parseResponse((await c.cmd('LIST')).bytes)
console.log('LIST1 first:', p1.first, 'rows:', splitLines(p1.body).length, 'term:', p1.sawTerminator)
console.log('DELE 1 again:', (await c.cmd('DELE 1')).bytes.toString().trim())
console.log('STAT:', (await c.cmd('STAT')).bytes.toString().trim())
console.log('RSET:', (await c.cmd('RSET')).bytes.toString().trim())
const p2 = parseResponse((await c.cmd('LIST')).bytes)
console.log('LIST2 first:', p2.first, 'rows:', splitLines(p2.body).length, 'term:', p2.sawTerminator)
await c.cmd('QUIT'); c.close()

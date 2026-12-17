// create-admin through the APP PROXY (:3118) — proves proxy POST path + 201.
import { APP, ADMIN_EMAIL, ADMIN_PW } from './secrets.mjs'
const r = await fetch(`${APP}/api/v1/auth/create-admin`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PW, name: 'Critic Admin' }),
})
console.log('status', r.status)
console.log(await r.text())

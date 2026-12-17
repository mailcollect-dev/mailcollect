# CLI quick pass vs the live real backend (:18089) with an mc_ token.
set -e
cd /c/Users/mauro/projects/mailcollect/docs/reports/critic-integ/scripts
node > cli-token.env <<'EOF'
import('./secrets.mjs').then(async ({ BACKEND, ADMIN_EMAIL, ADMIN_PW }) => {
  const r = await fetch(`${BACKEND}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: ADMIN_EMAIL, password: ADMIN_PW }) })
  const ck = r.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
  const tc = await fetch(`${BACKEND}/api/v1/auth/tokens`, { method: 'POST', headers: { cookie: ck, 'content-type': 'application/json' }, body: JSON.stringify({ label: 'critic-cli', scopes: 'user' }) })
  const tb = await tc.json()
  const ml = await fetch(`${BACKEND}/api/v1/messages?limit=50`, { headers: { cookie: ck } })
  const msgs = (await ml.json()).items
  const m1 = msgs.find(m => m.subject === 'u2-only memo for alpha')
  console.log(`export MC_TOKEN=${tb.token}`)
  console.log(`export M1_ID=${m1.id}`)
})
EOF
. ./cli-token.env
export MAILCOLLECT_URL=http://127.0.0.1:18089
export MAILCOLLECT_TOKEN="$MC_TOKEN"
cd /c/Users/mauro/projects/mailcollect
echo '== list =='
npx tsx cli/src/main.ts messages list --subject "team bulletin" --json | head -c 400; echo
echo '== wait (seed in 2s) =='
( sleep 2 && node docs/reports/critic-integ/scripts/seed_m8.mjs ) &
npx tsx cli/src/main.ts wait --subject "eighth edition" --timeout 8 --json; echo "wait exit=$?"
echo '== export byte-exact =='
npx tsx cli/src/main.ts messages export "$M1_ID" -o docs/reports/critic-integ/cli_export.eml -q
node -e "
import('crypto').then(async ({createHash}) => {
  const fs=await import('fs');
  const cli=fs.readFileSync('docs/reports/critic-integ/cli_export.eml');
  const r=await fetch('http://127.0.0.1:18089/api/v1/messages/'+process.env.M1_ID+'/raw',{headers:{authorization:'***'+process.env.MC_TOKEN}});
  const api=Buffer.from(await r.arrayBuffer());
  const h=(b)=>createHash('sha256').update(b).digest('hex');
  console.log('cli sha:',h(cli)); console.log('api sha:',h(api));
  console.log(h(cli)===h(api)&&cli.length===api.length ? 'BYTE-EXACT OK ('+cli.length+' bytes)' : 'MISMATCH');
})"

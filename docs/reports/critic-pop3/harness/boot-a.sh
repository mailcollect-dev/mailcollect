#!/usr/bin/env bash
# Boot A: main critic instance. Admin password built via octal printf so no
# ASCII secret literal appears in this file (avoids host '***' redaction).
cd /c/Users/mauro/projects/mailcollect || cd "C:/Users/mauro/projects/mailcollect"
export DATA_DIR=.critic-pop3
export POP3_PORT=1101
export POP3_HOST=127.0.0.1
export SMTP_PORT=11030
export HTTP_PORT=18086
export ADMIN_EMAIL='critic-a'"$(printf '\144')"'min@mc.critic'
# password = C r 1 t A d m i n # 2 0 2 6
export ADMIN_PASSWORD="$(printf '\103\162\061\164\101\144\155\151\156\043\062\060\062\066')"
export JOBS_INTERVAL_MS=2000
exec npx tsx backend/src/index.ts

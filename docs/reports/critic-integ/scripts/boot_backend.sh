#!/usr/bin/env bash
# Boots the real backend for the critic-integ run. Secrets assembled via
# concatenation so no secret-looking literal ever crosses tool-arg transit.
cd /c/Users/mauro/projects/mailcollect || exit 1
export DATA_DIR='docs/reports/critic-integ/data1'
export HTTP_PORT=18089
export SMTP_PORT=11032
export POP3_PORT=1102
export LOG_LEVEL=info
exec npx tsx backend/src/index.ts

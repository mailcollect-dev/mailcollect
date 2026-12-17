#!/usr/bin/env bash
# Boot the real backend for the critic-integ run-2 wave.
cd /c/Users/mauro/projects/mailcollect
export DATA_DIR=docs/reports/critic-integ/data2
export HTTP_PORT=18089 SMTP_PORT=11032 POP3_PORT=1102 LOG_LEVEL=info
export JWT_ACCESS_TTL="${JWT_ACCESS_TTL:-600}"
exec npx tsx backend/src/index.ts

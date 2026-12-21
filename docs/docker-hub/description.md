**MailCollect** — self-hosted, multi-user mail catcher. SMTP in → webmail, admin console, CLI, rules, webhooks out. One container for local/dev testing, multi-container for a team.

    docker run -d --name mailcollect -p 3000:3000 -p 1025:1025 -v mc-data:/data \
      mailcollect/mailcollect-all:latest
    # UI http://localhost:3000 · send test mail to :1025

Images:

| Image | Contents |
|---|---|
| `mailcollect` | backend + CLI (API/WS :8080, SMTP :1025, POP3 :1100) |
| `mailcollect-app` | Nuxt UI (:3000), proxy mode via `MC_BACKEND_URL` |
| `mailcollect-all` | full stack in one container (dev/test) |

Multi-arch: `linux/amd64` + `linux/arm64`.

**Why it is different:** MailCollect is multi-user from the ground up — real accounts, per-user/per-group visibility rules, folders/labels, retention jobs, an audit log, API tokens, and a blocking CLI (`mailcollect wait --subject deploy --timeout 120`) that drains the backlog first so CI never races delivery latency. A shared outbound relay for releasing mail to real recipients exists but is **off by default**: a dev instance cannot silently mail your customers.

**License: MIT.** These are binaries, and MIT's notice condition travels with them, so every image carries the grant and the full dependency notice list:

    docker run --rm --entrypoint sh mailcollect/mailcollect-all:latest \
      -c 'cat /app/LICENSE; wc -l /app/THIRD-PARTY-NOTICES.md'

Each image is labelled `org.opencontainers.image.licenses=MIT`. The dependency elections this project distributes under (dual-licensed packages, attributions) are recorded in `docs/THIRD-PARTY.md` in the source repository.

Source: https://github.com/mailcollect-dev/mailcollect · Docs: https://mailcollect.dev

**Reporting a security issue:** please open a *private* GitHub security advisory rather than a public issue — hardened defaults are part of what this project ships, and disclosure before a fix helps nobody.

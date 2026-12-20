# Docker Hub repository description (paste into each repo's "Description")

The images are published to `mailcollect/*` on Docker Hub under the org
namespace this project owns. A `docker pull` is a distribution of MIT-licensed
binaries, so the terms belong next to the binaries — that is what this text is
for. Set it on all three repositories (`mailcollect`, `mailcollect-app`,
`mailcollect-all`) in Docker Hub → repository → Description (short description:
`Self-hosted, multi-user mail catcher — SMTP in, webmail/API/CLI out (MIT)`).

```markdown
**MailCollect** — self-hosted, multi-user mail catcher. SMTP in → webmail,
admin console, CLI, rules, webhooks out. One container for local/dev testing,
multi-container for team deployments.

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

**License: MIT.** Every image carries `LICENSE` and `THIRD-PARTY-NOTICES.md` at
`/app`, and is labelled `org.opencontainers.image.licenses=MIT`:

    docker run --rm --entrypoint sh mailcollect/mailcollect-all:latest \
      -c 'cat /app/LICENSE; wc -l /app/THIRD-PARTY-NOTICES.md'

The source repository is currently private; the corresponding source for any
published tag is available from the maintainer on request. Security reports:
private disclosure preferred (see the project README).
```

Push via the API if you prefer (needs a Docker Hub personal access token, not
the Docker Desktop login):

```bash
curl -sS -X PUT -H "Content-Type: application/json" \
  -u "<hub-user>:<hub-access-token>" \
  -d @description.json \
  "https://hub.docker.com/v2/repositories/mailcollect/mailcollect-all/"
```

`description.json` = `{"description": "<the markdown block above>"}`.

# Docker Hub listings (terms where the binaries live)

A `docker pull` distributes MIT-licensed binaries, so the licence has to be
discoverable where the binaries are — not only in the source repository. Two
layers:

1. **Inside the image** — `LICENSE` and `THIRD-PARTY-NOTICES.md` at `/app`, plus
   the OCI label `org.opencontainers.image.licenses=MIT` (asserted by CI, see
   [`../THIRD-PARTY.md`](THIRD-PARTY.md)).
2. **Next to the image** — the Docker Hub repository summary + full description.
   The canonical text is versioned in this repo:
   [`docker-hub/description.md`](docker-hub/description.md) and
   [`docker-hub/short-description.txt`](docker-hub/short-description.txt).

## Updating the listings

`release.yml` runs `node scripts/set-dockerhub-description.mjs` after every
release push (`continue-on-error`, so a Hub API hiccup never fails a release),
using the existing `DOCKERHUB_USERNAME` / `DOCKERHUB_TOKEN` secrets. The script
PUTs the text and then GETs it back to verify it landed.

Manually, any time you want:

```bash
# see what would be sent, without authenticating
node scripts/set-dockerhub-description.mjs --dry-run

# apply it (needs a Docker Hub PAT with read/write repository scope —
# the Docker Desktop login is not an API credential)
DOCKERHUB_NAMESPACE=mailcollect DOCKERHUB_USERNAME=… DOCKERHUB_TOKEN=*** \
  node scripts/set-dockerhub-description.mjs
```

Read-only check of the current state (no credentials needed):

```bash
curl -s "https://hub.docker.com/v2/repositories/mailcollect/mailcollect-all/" \
  | jq '{description, full_description: (.full_description|length)}'
```

Keep the text honest: it states the MIT grant, where the notices live inside the
image, the dependency-elections document, and the private-disclosure route for
security reports. If a claim in it stops being true (a port, an image, the source
location), fix the file and re-run the script rather than editing the Hub UI.

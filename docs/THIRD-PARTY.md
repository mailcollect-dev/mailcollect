# Third-party licensing — elections and audit trail

MailCollect is MIT (`../LICENSE`). Every dependency below keeps **its own**
license: nothing here is relicensed, and nothing here is copyleft in a way that
can reach our code. The generated list of what ships is
[`THIRD-PARTY-NOTICES.md`](../THIRD-PARTY-NOTICES.md): **867 packages** under
16 distinct license terms, derived from the production graph in
`pnpm-lock.yaml` for the workspaces that ship (`shared`, `backend`, `cli`,
`app`; the Playwright `harness` workspace is a test driver and is never
distributed). Regenerate with `pnpm run notices`, CI enforces it with
`pnpm run notices:check` — which asserts that **every** production package
appears in the file under a license id (and that nothing stale remains), rather
than comparing rendered bytes, because which package's license *text* is readable
from a local store depends on the OS.

**Decision (2026-12-20): stay MIT.** Reasons: it matches the license of the whole
dependency tree, it is the norm for self-hosted dev tools, and it carries no
administrative overhead. MIT's two costs are known and accepted: (1) no express
patent grant to users, and (2) anyone may take the code and close-fork it.
Revisit **before** accepting outside contributions — relicensing later requires
every contributor's consent, and as of this writing the sole author of every
commit owns the whole tree, so a switch (e.g. to Apache-2.0 for its patent
grant) is currently a one-commit change. `CONTRIBUTING.md` requires DCO
sign-off precisely so that boundary stays auditable.

## License elections for dual-licensed dependencies

Some packages offer a choice. We distribute under the permissive option; this is
the record of that election (`SEE ../THIRD-PARTY-NOTICES.md` for the verbatim
terms).

| Package | Offered | Used | Why |
|---|---|---|---|
| `@zone-eu/mailsplit` (runtime, via `mailparser`) | MIT **or** EUPL-1.1+ | **MIT** | EUPL is share-alike and compatible-license-loaded; there is no reason to be presumed to have taken it |
| `node-forge` (build-time, via `nitropack` → `listhen`) | BSD-3-Clause **or** GPL-2.0 | **BSD-3-Clause** | keep the GPL-2.0 option out of the distribution entirely |
| `type-fest` (types only) | MIT **or** CC0-1.0 | **MIT** | no practical difference; recorded for completeness |
| `@cloudflare/kv-asset-handler` | MIT **or** Apache-2.0 | **MIT** | transitive in the Nuxt toolchain; MIT avoids the Apache NOTICE bookkeeping for a build-time package |

## Attribution that is required, not optional

- **`caniuse-lite` — CC-BY-4.0.** Attribution required. It is a **build-time**
  data set (browserslist/Vite pipeline): verified absent from the shipped
  `app/.output` bundle, so no data set is redistributed in the images. Credit:
  *browser data © caniuse contributors, CC-BY-4.0, https://github.com/Fyrd/caniuse-lite*.
- **`vaul-vue@0.4.1`** (transitive of `@nuxt/ui`, in the app's **runtime** graph):
  the npm tarball declares **no license field and ships no license file**. The
  grant comes from the upstream repository, which is **MIT**:
  https://github.com/unovue/vaul-vue (`LICENSE`). Recorded here so the gap never
  has to be re-investigated; if we ever vendor or fork it, carry that MIT text.
- **Apache-2.0 §4(d) NOTICE duty.** An Apache-2.0 dep whose archive carries a
  `NOTICE` file requires its contents to be reproduced in a distributed work. In
  the shipped production graph that is exactly one component — `bare-path@3.1.3`
  (Nuxt build graph) — and its NOTICE is reproduced verbatim in the
  `Apache-2.0 §4(d) notices` section of `THIRD-PARTY-NOTICES.md`, which the
  images carry at `/app`. (`playwright` also ships a NOTICE; it belongs to the
  test-only `harness` workspace and is in no image, so it is out of scope of the
  notices file.)
- **MCP TypeScript SDK v2 (Apache-2.0, backend runtime).** The in-server MCP
  endpoint (`docs/MCP.md`, opt-in `MCP_ENABLED=1`) adds `@modelcontextprotocol/server@2.6.0`,
  `@modelcontextprotocol/node@2.1.3`, `@modelcontextprotocol/core@2.6.0` and
  `@opentelemetry/api@1.10.0` to the shipped backend graph (plus MIT `hono@4.13.28` /
  `@hono/node-server@2.1.13` through the Node adapter): notices 861 → 867 packages, same
  16 terms. Apache-2.0 is permissive and compatible with the MIT project grant; none of
  these archives ships a `NOTICE` file (checked 2026-12-24), so the §4(d) notices section
  above is unchanged. The SDK's build/test-only sibling `@modelcontextprotocol/client` is
  a backend devDependency and not part of the shipped graph.

## Copyleft present, and why it stays out of the shipped artifact

`lightningcss` and its platform binaries (`lightningcss-linux-x64-gnu`,
`lightningcss-linux-arm64-musl`, …) are **MPL-2.0** — file-level copyleft. It is
a **build-time** CSS transform in the Vite/Tailwind pipeline: verified that
`app/.output` contains **no `.node` native binary at all** (`find app/.output
-name '*.node'` → empty) and the only `lightningcss` strings in it are CSS
custom-property names the transformer emits (`--lightningcss-light`), so no
covered code is redistributed. It is never installed in the backend runtime
images either (`pnpm install --frozen-lockfile --prod --filter
@mailcollect/backend... --filter @mailcollect/cli...`). MPL's §3.3
source-availability duty therefore attaches to nothing we distribute. If that
ever changes (e.g. adopting lightningcss at runtime), keep those files
unmodified or release them under MPL — and say so here.

## Cross-platform completeness (the trap)

A local install only contains **this host's** optional binaries, so a scan of
`node_modules` alone misses what the `linux/amd64` + `linux/arm64` images
install — and a generator that reads the local install produces a different file
per OS. So the graph is read from **`pnpm-lock.yaml`** (`importers` +
`snapshots`), which is byte-identical on every host and lists every optional
platform variant. The delta on this Windows host is **137 packages**
(`@esbuild/*`, `@rollup/*`, `@rolldown/*`, `@tailwindcss/oxide-*`,
`@node-rs/argon2-*`, `lightningcss-*`, `fsevents`); their declared licenses live
in [`scripts/license-cache.json`](../scripts/license-cache.json), built from npm
registry metadata: **127 MIT + 10 MPL-2.0** (the lightningcss native variants
above). No copyleft other than that, and those 10 are build-time. After a
dependency change, `pnpm run notices` refreshes both the file and that cache;
`notices:check` fails if any production package is unaccounted for.

## What the images carry (verified)

All three images (`mailcollect`, `mailcollect-app`, `mailcollect-all`) place
`LICENSE` and `THIRD-PARTY-NOTICES.md` at `/app` and set
`org.opencontainers.image.licenses=MIT`. The backend images additionally keep
each runtime dependency's own `LICENSE` under
`/app/node_modules/.pnpm/<pkg>/node_modules/<pkg>/LICENSE`; the UI image relies
on the notices file because the Nitro bundle has no per-package license files
left in it.

```bash
docker run --rm --entrypoint sh mailcollect/mailcollect-all:latest \
  -c 'cat /app/LICENSE; wc -l /app/THIRD-PARTY-NOTICES.md'
```

## Things this project does **not** claim

- No warranty of any kind: the dependency audit is a license audit, not a
  security review — CVE scanning lives in `docs/reports/` (trivy).
- Not a patent opinion. The one near-miss identified in the FTO pass
  (Salesforce US 10,037,316, "selective capture of incoming email", expires
  ~Dec 2035) does not read on this architecture: no multi-tenant mail server, no
  one-shot capture request, no delivery of matched mail. Prior art predating its
  filing: MailDev (repo created 2013-03-31), MailHog (2014-04-16). USPTO/WIPO
  registers were not exhaustively searched; treat this as engineering due
  diligence, not clearance.
- Brand: "MailCollect" has **0 hits** as a trade mark in the EUIPO register
  (control query "Mailchimp" returns 5). The name is descriptive, which cuts
  both ways: hard to enforce against us, impossible for us to own. The
  third-party module "MailCollect" in Open-Capture/MEM Courrier (FR, document
  capture) is unrelated to this project and we do not reference it.

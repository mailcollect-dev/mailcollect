# POP3 Module Critic Report — mailcollect (2026-12-16)

**Score: 8.8 / 10 — GATE PASS (≥8.5)** · 143 adversarial checks · 3 server boots · 0 crashes · 0 framing collapses

Live harness (`harness/`, raw node:net + curl + python poplib). JSON results in `results/`, machine-readable verdict in `report.json`.

## Group results
| # | Group | Checks | Result |
|---|-------|--------|--------|
| 1 | Framing torture (lone-dot, `..`, NUL-binary, bare-LF, no-final-NL, sizes) | 57 | 56 pass + 1 by-design datum (see ruling) |
| 1b | Real-client interop (curl, poplib RETR) | 2 | both byte-exact |
| 2 | TOP edges (999999, n=0, stuffed, -1/garbage/unknown) | 12 | all pass |
| 4 | Session (UIDL/LIST/DELE errors, RSET, QUIT-in-AUTH, pipelined bursts) | 16 | all pass |
| 3 | Auth (stray PASS, USER×2, disabled, UTF-8 pw, >512B, 10 rapid fails, timing) | 14 | all pass |
| 5 | Concurrency/isolation (5 users, rules, shared msg, anon refused) | 17 | all pass |
| 6 | Caps/env (limit=4 → 5th -ERR+close, slot reuse, idle 3.5s, PORT=0 disabled) | 8 | all pass |
| 7 | Cross-protocol (DELE vs REST, REST-del vs POP3, purge under open session) | 17 | all pass |

## RULING on the RETR dot-stuffing deviation — **ACCEPT**
- The deviation from RFC 1939 §3 is real. But the alternative (spec-literal no-stuffing) breaks `<CRLF>.<CRLF>` framing for any stored body containing a lone-`.` line: response truncates and remaining body lines desync the whole session.
- Measured cost of stuffing: naive non-unstuffing reader sees +1 leading dot per dot-leading body line (4 bytes on the dotstorm fixture); **all 9 other fixtures byte-exact in both client modes**, NUL bytes and UTF-8 survive.
- Real clients tested **un-stuff and reconstruct byte-exact**: curl RETR → 166 == stored 166 bytes; python poplib → exact including lone-dot lines. Un-stuff is the exact inverse of the server's stuffing rule (proven across fixtures; over-stripping impossible).
- Conditions: report post-stuffing octet count in the `+OK` RETR line (issue F1); keep the README deviation note.

## Issues ranked
1. **MED X1** — DELE asymmetry (documented decision): POP3 DELE+QUIT is registry-only — REST/UI never see it (verified), restart resurrects; REST soft-delete *is* honored by POP3. Fine for a dev catcher; unify at IMAP milestone.
2. **LOW-MED F1** — `+OK`/LIST octets are pre-stuffing raw size; a client that trusts the announced count would under-read a stuffed RETR (framing-first clients unaffected, verified).
3. **LOW A1** — no POP3-side login rate-limit/lockout (spec-permitted; argon2 cost throttles).
4. **LOW A2** — unknown-user path skips argon2 (enumeration oracle); measured ghost-vs-wrongpw Δ14ms inside 250ms quiet window — not practically exploitable.
5. **LOW P1** — repeat DELE → `-ERR` (RFC tolerates +OK; benign).
6. **LOW P2** — bare-CR line starts not stuffed (theoretical; POP3 clients treat CR as data).
7. **INFO P3** — boot tolerates POP3 EADDRINUSE (continues without POP3) while SMTP/HTTP failure is fatal — sensible sidecar asymmetry.

## Builder-decision adjudications
- (1) RETR dot-stuffing → **ACCEPT** (evidence above).
- (2) DELE = in-memory per-listener registry, REST untouched, restart restores → **ACCEPT as documented**, flagged MED X1: Thunderbird-class users will see re-downloads after restart and deletions invisible to the UI.
- (3) anonymous not POP-capable; APOP/STLS `-ERR` → **ACCEPT** (verified: sentinel-hash login refused; CAPA honestly lists USER/UIDL/TOP/PIPELINING only).
- (4) per-session numbering + stable UIDL=msg-id, LIST octets = raw size → **ACCEPT** with F1 caveat (contiguous renumbering and UIDL stability verified live).

## Coverage notes
- Group 6 "max-connections exhaust" and idle timeout tested on a second boot with `POP3_MAX_CONNECTIONS=4 POP3_TIMEOUT_MIN=0.05` (idle kill measured at 3533 ms).
- Thunderbird itself not run (no binary); curl + poplib used as byte-exactness proxies for framing-conformant clients.
- Retention purge under open POP3 session exercised via `ttlSeconds=1` + 2s jobs tick: mid-session RETR → clean `-ERR`, session survives, dead-id QUIT-commit harmless.

Cleanup: all servers killed, `.critic-pop3` DATA_DIR removed.

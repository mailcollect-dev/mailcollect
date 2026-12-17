# Deployment notes

## Login rate limiting behind the app proxy (nits N2)

The app server (`app/server/utils/backendProxy.ts`) behaves like nginx and
**always appends the real client IP to `X-Forwarded-For`** when it forwards to
the backend. The backend consults XFF for the login/create-admin limiter
buckets **only** when `MC_TRUST_PROXY=1`; by default it buckets on the socket
IP.

Recommended pair:

- the app proxy always sets XFF (built-in, no config), and
- set backend `MC_TRUST_PROXY=1` **only when the app proxy is the sole ingress**
  to the backend (single-hop deployment; the backend port is not otherwise
  reachable).

Caveat: with `MC_TRUST_PROXY=1` the first XFF entry is fully client-supplied on
that hop, so a client that rotates XFF values can mint unlimited limiter
buckets (proven in `docs/reports/critic-integ/`, M3t3). That is exactly why the
flag stays off by default: if anything other than the trusted app proxy can
reach the backend directly, leave `MC_TRUST_PROXY` unset and accept socket-IP
bucketing.

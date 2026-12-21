# Contributing

MailCollect is MIT-licensed (`LICENSE`). Small, focused pull requests are welcome
— the roadmap and the verified state of each module live in
[`PROJECT_NOTES.md`](PROJECT_NOTES.md) and [`docs/STATUS.json`](docs/STATUS.json),
so start there before writing code.

## Sign your work (DCO)

Every commit must carry a `Signed-off-by:` trailer, i.e. be signed with
`git commit -s`. That is the Developer Certificate of Origin
(<https://developercertificate.org>): it states that you are entitled to submit
the change under this project's MIT license and that you agree the project may
distribute it. No CLA, no paperwork beyond that trailer.

```bash
git commit -s -m "fix(backend): ..."
```

Why this is enforced from day one: the licensing posture of a project gets much
harder to change once it has contributors. As long as the tree is the work of a
single author, a license decision (see `docs/THIRD-PARTY.md`) is one commit. Keep
it that way for outside contributions by keeping provenance explicit.

## Ground rules

- One logical change per commit; Conventional Commits (`fix(backend): …`,
  `feat(cli): …`, `docs: …`).
- Releases follow GitLab flow with release branches and a changelog entry per
  release — see [`docs/RELEASE-FLOW.md`](docs/RELEASE-FLOW.md).
- Run the gates locally before pushing:
  ```bash
  pnpm install
  pnpm run typecheck
  pnpm run test
  pnpm run notices:check   # only if you touched dependencies
  ```
- If you change dependencies, regenerate the notices and commit them:
  `pnpm run notices`. What each dual-licensed dependency is distributed under is
  a deliberate election recorded in [`docs/THIRD-PARTY.md`](docs/THIRD-PARTY.md) —
  update that file in the same PR when the tree changes.
- No new runtime dependency without stating its license in the PR description
  (copyleft — GPL/AGPL/LGPL/MPL/COPYLEFT-looking "source available" licenses —
  will be rejected for the shipped runtime set).

## Reporting security issues

Please use a **private security advisory** on GitHub rather than a public issue
(see the Security section of the README). Hardened defaults and the pentest
rounds are part of what this project ships; a disclosed-in-public vulnerability
helps nobody until it is fixed.

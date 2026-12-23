# Release flow (GitLab flow with release branches)

`main` is the integration branch: every feature/fix lands there via normal
commits (DCO-signed, Conventional Commits). Releases come from dedicated
**release branches**.

## Cutting a release (e.g. 1.2.0)

1. Make sure `main` is green (CI) and contains everything the release should
   ship.
2. Bump the version everywhere: `node scripts/bump-version.mjs 1.2.0` (root +
   `shared`/`backend`/`cli`/`app`/`harness` package.json) and commit as
   `chore(release): 1.2.0`. CI's `version` job enforces the rule: a `v*` tag
   must equal the package.json version; the CLI's `--version` is read from
   `cli/package.json` at runtime.
3. Generate the changelog section and add it to `CHANGELOG.md` on `main`:
   `node scripts/changelog.mjs v1.1.0 HEAD --date YYYY-MM-DD` → paste the
   printed section under the header (commit as `docs(changelog): 1.2.0`).
4. Cut the branch: `git branch release/1.2` from `main`, push it.
   From this point the branch only receives **fixes for what is already in
   it** — no features.
5. Tag on the release branch: `git tag -a v1.2.0 release/1.2 -m "v1.2.0"` and
   push the tag.
6. Publish: `gh release create v1.2.0 --target release/1.2
   --notes-file <section>` — publishing the release is what triggers
   `release.yml` (multiarch images to Docker Hub + Hub listing refresh).

## Patch releases (1.2.1, …)

Apply the fix **on `release/1.2`**, bump the version
(`node scripts/bump-version.mjs 1.2.1` — include that in the release commit),
regenerate a changelog section for the delta, tag `v1.2.1` on the branch,
publish the release against the branch. Then merge the release branch back
into `main` (`git merge release/1.2`) so the fix is not lost.

## Rules

- Never force-push a release branch or move a released tag.
- Features go to `main` only; the next `release/<minor>` branch picks them up.
- Every published tag must have a matching `CHANGELOG.md` section — the
  generator script plus GitHub notes are derived from the same section.
- Every published tag must match the package.json version across the root and
  all workspaces (CI `version` job runs `scripts/check-version.mjs` on tag
  pushes; `mailcollect --version` reads `cli/package.json`).
- The v1 line (`release/1.2`) stays supported until the next minor branch is
  cut.

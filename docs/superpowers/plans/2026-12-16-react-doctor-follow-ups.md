# React Doctor follow-ups Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add the official React Doctor GitHub Action as an advisory pull-request review workflow that runs the pinned `react-doctor` through Bun, and shrink the Docker runtime image to production dependencies only, with the Prisma CLI available for boot-time migrations.

**Architecture:** A new `.github/workflows/react-doctor.yml` installs dependencies with Bun and runs `millionco/react-doctor@v2` in advisory mode (`blocking: none`); `ci.yml` and its `check` job stay the strict gate. The Dockerfile gains a `prod-deps` stage (`bun install --frozen-lockfile --omit dev --ignore-scripts`) whose `node_modules` the runtime stage copies instead of the build stage's; `prisma` moves to `dependencies` because the container command runs `prisma migrate deploy` on boot.

**Tech Stack:** Bun 1.4.3 (`bun install --omit dev`, `bunx`), GitHub Actions (`actions/checkout@v4`, `oven-sh/setup-bun@v2`, `millionco/react-doctor@v2` composite action), Docker multi-stage build on `oven/bun:1.4.3`, react-doctor 0.9.23, Prisma 7 CLI.

**Spec:** `docs/superpowers/specs/2026-12-16-react-doctor-follow-ups-design.md`

## Global Constraints

- Bun only. Never npm/npx/pnpm/yarn, including inside the workflow file. The Action must run the `react-doctor` pinned in `package.json` (`0.9.23`), which the `bun install` step in the workflow provides.
- `ci.yml` is not edited. The `check` job's `bun run test:check` remains the only strict gate; the new `react-doctor` job is advisory (`blocking: none`) and never a required check.
- Action references: `actions/checkout@v4`, `oven-sh/setup-bun@v2` (matching `ci.yml`) and `millionco/react-doctor@v2` — never `@main`.
- Workflow permissions exactly `contents: read`, `pull-requests: write`, `issues: write`, `statuses: write`; `REACT_DOCTOR_NO_TELEMETRY: '1'` on the Action step; `comment-on-clean: false`.
- `package.json` keeps the exact spec `"prisma": "7"` when it moves from `devDependencies` to `dependencies`; `bun.lock` is updated in the same commit so `bun install --frozen-lockfile` keeps passing.
- Both Docker stages use `oven/bun:1.4.3`. No new `ENV`, no other change to the runtime stage beyond the `node_modules` source.
- Do not fake React Compiler detection (no `react-compiler-runtime` dependency, no `package.json#babel`). The React Compiler cleanup rules are dropped, not configured.
- Formatting and lint as `bun fmt` / `bun lint` enforce (tabs, single quotes, no semicolons). `bun run test:check` must pass before claiming any task done.
- Commits are conventional prefixes already used in this repo (`feat:`, `fix:`, `docs:`, `chore:`); only the files listed in a task are staged.

## Review Focus

1. A pull request that introduces an error-severity finding must leave the `react-doctor` job green (advisory) while `check` fails. Pinned by Task 1 step 7 (probe commit: job conclusions).
2. Fork pull requests have a read-only token: comments and status are skipped, the scan still runs and the job stays green. Covered by the same advisory setting; pinned by Task 1 step 2 (`blocking: none` present) and step 6's documented note, since no fork can be exercised from this repo.
3. A shallow checkout would silently degrade `scope: changed` to "all findings in changed files". Pinned by Task 1 step 2 (`fetch-depth: 0`) and step 7 (the sticky comment carries no "could not reach the base branch" warning).
4. The runtime image must not lose anything the server needs at boot now that devDependencies are gone (the Prisma CLI is the known one; anything else shows only at boot). Pinned by Task 2 step 5 (fresh-database boot smoke: both migrations applied, startup log, HTTP 200, bot prerender 200).
5. `--ignore-scripts` skips every postinstall; a runtime step that depended on one would fail at boot. Pinned by Task 2 step 4 (Lightpanda binary and `node_modules/.bin/prisma` present in the image) and step 5 (boot smoke); the fallback is written in step 5.

---

### Task 1: React Doctor pull-request review workflow

**Files:**
- Create: `.github/workflows/react-doctor.yml`
- Modify: `docs/agents/commands.md` (React Doctor section: the final "Not enabled" paragraph)
- Modify: `docs/superpowers/README.md` (Specs and Plans tables)
- Commit: `docs/superpowers/specs/2026-12-16-react-doctor-follow-ups-design.md`, `docs/superpowers/plans/2026-12-16-react-doctor-follow-ups.md` (already written, uncommitted)

**Interfaces:**
- Produces: workflow `React Doctor` with job `react-doctor`, triggered on `pull_request` only. Task 2 does not depend on it; `ci.yml` is unchanged.

- [ ] **Step 1: Create the workflow file**

`.github/workflows/react-doctor.yml` with the content of the spec's *Decisions › Workflow* block, verbatim (triggers, permissions, concurrency, the four steps, the `with:` and `env:` values, comments included).

- [ ] **Step 2: Verify the file locally**

Run: `bun -e "import { parse } from 'yaml'; parse(await Bun.file('.github/workflows/react-doctor.yml').text()); console.log('yaml ok')"`

Expected: `yaml ok` (the `yaml` package is already in `node_modules`).

Run: `grep -c -E 'blocking: none|fetch-depth: 0|millionco/react-doctor@v2|REACT_DOCTOR_NO_TELEMETRY|comment-on-clean: false' .github/workflows/react-doctor.yml`

Expected: at least `8` matching lines (Review Focus 2 and 3 are pinned here: `blocking: none` and `fetch-depth: 0`).

Run: `grep -n -E '\b(npm|npx|pnpm|yarn)\b' .github/workflows/react-doctor.yml || echo 'no other package manager'`

Expected: `no other package manager`.

- [ ] **Step 3: Document the workflow in `docs/agents/commands.md`**

In the `## React Doctor` section, replace the whole paragraph that starts `Not enabled (spec non-goals, see` with these two paragraphs:

```markdown
Pull-request reviews: `.github/workflows/react-doctor.yml` runs the official GitHub Action (`millionco/react-doctor@v2`) on every pull request. It installs dependencies with Bun (`bun install --frozen-lockfile --ignore-scripts`), so the Action runs the `react-doctor` version pinned in `package.json` (it detects `bun.lock` and runs the installed binary through `bun run react-doctor`) and reports only the findings a pull request introduced: one sticky summary comment, inline review comments on the changed lines, and a commit status with the error and warning counts. It is advisory (`blocking: none`) and never fails — the strict gate stays `bun run test:check` in the `check` job of `ci.yml`. It is offline like the gate (`REACT_DOCTOR_NO_TELEMETRY=1`), so the comment and the status show counts, not a score. Clean scans post no comment (`comment-on-clean: false`); an existing comment is updated after a fix. A pull request that changes no React-eligible file (`.tsx`/`.jsx`) is skipped: no comment, status "Skipped". Fork pull requests get a read-only token, so they get no comment or status while the scan still runs.

Not enabled: React Compiler cleanup rules. `react-doctor` 0.9.23 has no config switch for them — the compiler-gated diagnostics load only when the compiler is detected through a Babel/Vite/Next/Rsbuild/Rspack/Expo configuration or a `react-compiler-runtime` dependency, none of which a `Bun.build` project has, and `react-doctor/react-compiler-no-manual-memoization` is retired upstream (opt-in, off by default). Revisit when bumping `react-doctor` (skill refresh recipe above); never fake detection with an unused dependency or a `package.json#babel` entry.
```

- [ ] **Step 4: Index the spec and plan**

`docs/superpowers/README.md` — append to the Specs table:

```markdown
| 2026-12-16 | [React Doctor follow-ups](specs/2026-12-16-react-doctor-follow-ups-design.md) | In progress |
```

and to the Plans table:

```markdown
| 2026-12-16 | [React Doctor follow-ups](plans/2026-12-16-react-doctor-follow-ups.md) | React Doctor follow-ups design |
```

- [ ] **Step 5: Commit**

Run: `bun run test:check`

Expected: passes (docs and workflow only; the doctor step prints `0 errors • 0 warnings`).

```bash
git add .github/workflows/react-doctor.yml docs/agents/commands.md docs/superpowers/README.md docs/superpowers/specs/2026-12-16-react-doctor-follow-ups-design.md docs/superpowers/plans/2026-12-16-react-doctor-follow-ups.md
git commit -m "feat: add react-doctor GitHub Action for PR reviews"
```

- [ ] **Step 6: Verify the skipped path on a real pull request**

Push the branch and open a pull request against `main` (GitHub UI or `gh pr create`).

Expected on the pull request:
- Job `react-doctor` succeeds. In its log, the steps that resolve a version and restore the Action's install/scan caches are skipped (the installed, pinned `react-doctor` was used), and the output has no score line and no share URL.
- No sticky comment is created; the commit status `React Doctor` reads `Skipped — no React files changed` (the change touches no `.tsx`/`.jsx` file).
- Job `check` passes as before.

- [ ] **Step 7: Verify findings on a probe commit** (Review Focus 1 and 3)

Create `frontend/components/rd-pr-probe.tsx`:

```tsx
export function RdPrProbe() {
	return <img src="/probe.png" />
}
```

Commit and push with the pre-push gate bypassed (the probe is an intentional error-severity finding):

```bash
git add frontend/components/rd-pr-probe.tsx
git commit -m "test: react-doctor PR probe"
git push --no-verify
```

Expected on the pull request:
- Job `react-doctor` still succeeds (advisory). A sticky comment appears listing `react-doctor/alt-text` with `frontend/components/rd-pr-probe.tsx:2`, and carries no "could not reach the base branch" warning. One inline review comment sits on the probe's `<img>` line. The commit status reads `1 error · 0 warnings`.
- Job `check` fails at `bun run doctor` (the same finding; exit code 1).

Remove the probe in a follow-up commit and push normally (do not `git reset --hard`: the worktree may hold unrelated uncommitted edits):

```bash
git rm frontend/components/rd-pr-probe.tsx
git commit -m "test: drop react-doctor PR probe"
git push
```

Expected: the next run succeeds; against the base branch the pull request again changes no React-eligible file, so the sticky comment is refreshed to the skipped note and the inline comment is removed; job `check` passes again.

- [ ] **Step 8: Verify the gate**

Run: `git status --short`

Expected: no `rd-pr-probe.tsx` entry (added then deleted across the two probe commits); only unrelated pre-existing modifications, if any.

---

### Task 2: Production-only dependencies in the Docker runtime image

**Files:**
- Modify: `package.json` (`prisma` moves from `devDependencies` to `dependencies`), `bun.lock` (regenerated by `bun install`)
- Modify: `Dockerfile` (new `prod-deps` stage; runtime stage's first `COPY` source)
- Modify: `docs/agents/deployment.md` (Image bullet), `docs/superpowers/README.md` (spec row status)

**Interfaces:**
- Consumes: nothing from Task 1.
- Produces: image whose `node_modules` is `bun install --frozen-lockfile --omit dev --ignore-scripts` of the committed lockfile; `prisma` CLI present at `node_modules/.bin/prisma`.

- [ ] **Step 1: Record the baseline image** (before any edit)

Run: `docker build -t mino-starter:baseline . && docker run --rm mino-starter:baseline sh -c 'ls node_modules | wc -l; du -sh node_modules'`

Expected: two numbers, recorded in the commit message body. A full install measures about 245 top-level packages and 600–650 MB (the local macOS measurement is 640 MB; Linux differs slightly).

- [ ] **Step 2: Move `prisma` to runtime dependencies**

In `package.json`, remove `"prisma": "7"` from `devDependencies` and add `"prisma": "7"` to `dependencies`, keeping alphabetical order (before `prisma-adapter-bun-sqlite`).

Run: `bun install`

Expected: `bun.lock` changes (workspace manifest section only); `bun install --frozen-lockfile` then passes; `bun run db:generate` still works.

- [ ] **Step 3: Add the `prod-deps` stage**

In `Dockerfile`, insert this stage after the build stage's Lightpanda `RUN` and before the final `FROM oven/bun:1.4.3`:

```dockerfile
# Runtime dependencies only: everything under `dependencies` (the Prisma CLI
# included — it runs `migrate deploy` on boot). Lifecycle scripts are skipped:
# the generated Prisma client is copied from the build stage and the Lightpanda
# binary is downloaded there explicitly.
FROM oven/bun:1.4.3 AS prod-deps
WORKDIR /app
COPY package.json bun.lock bunfig.toml ./
RUN bun install --frozen-lockfile --omit dev --ignore-scripts
```

In the runtime stage, change the first copy line from `COPY --from=build /app/node_modules ./node_modules` to:

```dockerfile
COPY --from=prod-deps /app/node_modules ./node_modules
```

Every other line of the runtime stage stays as it is.

- [ ] **Step 4: Build and inspect the image**

Run: `docker build -t mino-starter:prod-deps .`

Expected: the `prod-deps` stage's install prints a package count near 200 (locally the same install reports 199), far below the build stage's full install.

Run: `docker run --rm mino-starter:prod-deps sh -c 'ls node_modules | wc -l; du -sh node_modules; test -x node_modules/.bin/prisma && echo prisma-ok; test -x /root/.cache/lightpanda-node/lightpanda && echo lightpanda-ok; test ! -d node_modules/react-doctor && test ! -d node_modules/typescript && test ! -d node_modules/knip && echo dev-tooling-removed'`

Expected: about 126 top-level packages and 350 MB (versus the step 1 baseline), then `prisma-ok`, `lightpanda-ok`, `dev-tooling-removed` (Review Focus 5).

- [ ] **Step 5: Boot smoke test on a fresh database** (Review Focus 4)

```bash
docker run --rm -d --name rd-smoke -p 3100:3000 \
  -e DATABASE_URL=file:/tmp/smoke.db \
  -e BETTER_AUTH_SECRET='ExNy8Q9ALAjH2BEc31RrQ+KNFG4K+KjprJexVc9Xw80=' \
  -e BETTER_AUTH_URL=http://localhost:3100 \
  mino-starter:prod-deps
```

Wait for startup (retry up to 30 s):

```bash
for i in $(seq 1 30); do docker logs rd-smoke 2>&1 | grep -q 'mino-starter on' && break; sleep 1; done
docker logs rd-smoke 2>&1 | grep -E 'migrations? found|applied|mino-starter on|rror'
```

Expected: `prisma migrate deploy` reports 2 migrations found and applied (`20260721081431_init`, `20260820210313_add_account_issuer`), then the line `mino-starter on http://localhost:3000`; no `rror` line (no `Cannot find module`, no missing-plugin error).

Run:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3100/
curl -s -A 'Googlebot/2.1 (+http://www.google.com/bot.html)' -o /dev/null -w '%{http_code}\n' http://localhost:3100/
docker exec rd-smoke sh -c 'ls -la /tmp/smoke.db'
docker stop rd-smoke
```

Expected: `200`, `200` (the bot request is prerendered through the Lightpanda binary), the database file exists, container stops and is removed.

Fallback if boot fails:
- `Cannot find module '<pkg>'` for a package that is a devDependency → add that package to `dependencies` with the same spec, rerun `bun install`, rebuild, and name it in the commit message.
- A failure that points at a skipped postinstall artifact → drop `--ignore-scripts` from the `prod-deps` stage and, mirroring the build stage, add `COPY prisma ./prisma`, `COPY scripts ./scripts` and `ENV DATABASE_URL=file:./dev.db` before the `RUN` so `postinstall` can run; record the reason in the Dockerfile comment.

- [ ] **Step 6: Document the image**

`docs/agents/deployment.md` — replace the `**Image**` bullet with:

```markdown
- **Image**: `Dockerfile`, three stages. Build: installs all dependencies, runs `prisma generate`, bundles frontend to `dist/`, compiles CSS, downloads the Lightpanda binary. `prod-deps`: `bun install --frozen-lockfile --omit dev --ignore-scripts` — runtime dependencies only, no lifecycle scripts (the generated Prisma client and the Lightpanda binary come from the build stage). Runtime: copies `node_modules` from `prod-deps` and `dist`/`backend`/`shared`/`prisma`/`prisma.config.ts` from build, sets `DATABASE_URL=file:/data/prod.db` + `PORT=3000`, and runs `bun run db:deploy && bun run backend/server.ts` on boot (migrations are idempotent, safe to run every start). `prisma` is a runtime dependency for exactly that reason — anything the server needs at boot must be in `dependencies`. Prisma CLI runs under Bun in the `oven/bun` image.
```

`docs/superpowers/README.md` — change the follow-ups spec row's status from `In progress` to `Implemented`.

- [ ] **Step 7: Verify the whole gate**

Run: `bun run test:check`

Expected: passes; `bun run knip` does not report `prisma` (it is used by the `db:*` scripts).

- [ ] **Step 8: Commit**

```bash
git add package.json bun.lock Dockerfile docs/agents/deployment.md docs/superpowers/README.md
git commit -m "chore: install production dependencies only in the Docker runtime image" -m "node_modules in the image: <baseline packages>/<baseline size> -> <new packages>/<new size>"
```

- [ ] **Step 9: Post-merge deploy check**

After the branch merges, the `deploy` job on `push` to `main` builds and releases the image on Fly. Watch the release until the machine is running; confirm a request to the app URL returns 200. If the machine fails to boot, roll back with `flyctl releases rollback <previous-release-id>` and reopen this task with the boot log.

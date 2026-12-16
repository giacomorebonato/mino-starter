# React Doctor follow-ups design

## Goal

Land two of the follow-ups the [React Doctor design](2026-12-16-react-doctor-design.md) deferred — the official GitHub Action for pull-request comments, and a `--omit dev` runtime stage for the Docker image — and close the third (React Compiler cleanup rules) as not actionable, with the docs corrected.

## Why

- **PR reviews.** The CI `check` job runs a full React Doctor scan and fails on errors, but its log cannot tell a reviewer which findings *this pull request* introduced. The official Action (`millionco/react-doctor@v2`) reports exactly the PR-introduced findings: one sticky summary comment, inline review comments on the changed lines, and a commit status with the counts. Most code here is written by agents, so the human review of a PR is where that summary earns its keep.
- **Image size.** The Docker runtime stage copies the build stage's entire `node_modules`, which ships every devDependency (knip, lefthook, Playwright, TypeScript, react-doctor with ~745 transitive packages). Measured locally with `bun install --frozen-lockfile --ignore-scripts`: 640 MB and 245 top-level packages. Fly pushes and pulls the image on every deploy; a production-only install measures 349 MB and 126 packages with the Prisma CLI kept (130 MB / 41 packages without it).

## Goals

- Every pull request gets the Action's PR-introduced findings as a sticky comment, inline comments and a commit status. The job is advisory and never blocks; the strict gate stays `bun run test:check` in the `check` job of `ci.yml`.
- The Action runs the `react-doctor` version pinned in `package.json` (`0.9.23`), installed by Bun from the frozen lockfile, offline (no telemetry, no score API).
- The runtime image installs only `dependencies` (`bun install --omit dev`), boots, applies migrations, serves the SPA and prerenders bot requests exactly as today.
- `docs/agents/commands.md` describes the workflow and states the real situation of the React Compiler cleanup rules.

## Non-goals

- A second blocking gate, a `push` trigger for the workflow, or a change to branch protection (`check` remains the only required check). `ci.yml` is not edited.
- A runtime image without the Prisma CLI (applying pre-generated migration SQL instead of `prisma migrate deploy`): a further ~220 MB cut, left for later.
- React Compiler cleanup rules — dropped, see below.
- Switching the local `doctor` script or changing what fails the gate in `doctor.config.ts` (`noScore: true` is added there to keep every scan offline; it changes no gate semantics).

## Anti-goals

- `npm`/`npx`/`pnpm` anywhere, including inside the workflow; the Action resolving `react-doctor` from the registry (`version:` other than `latest` with no install, or no install step) instead of from the lockfile.
- Faking React Compiler detection (an unused `react-compiler-runtime` dependency or a `package.json#babel` entry) to switch rules on.
- A container boot that depends on the network (`bunx prisma@7 migrate deploy` at start), or an image that boots but cannot migrate, serve or prerender.

## Constraints

- Bun only; `bun install --frozen-lockfile` must keep passing in CI after the dependency move, so `bun.lock` is updated in the same commit as `package.json`.
- Workflow action versions match `ci.yml` (`actions/checkout@v4`, `oven-sh/setup-bun@v2` with `bun-version-file: .bun-version`); the React Doctor action is referenced as `millionco/react-doctor@v2`, never `@main`.
- Workflow permissions are the least the Action needs: `contents: read`, `pull-requests: write`, `issues: write`, `statuses: write`.
- Knip must stay clean: `prisma` is used through the `db:*` scripts, so moving it between dependency sections needs no knip ignore.
- Both Docker stages use `oven/bun:1.4.3` (the `.bun-version` pin).
- `bun run test:check` passes before each task is called done; formatting and lint as `bun fmt` / `bun lint` enforce.

## Findings that shape the design

1. **The Action supports Bun natively.** Its package-manager detection reads `bun.lock`, and when `react-doctor` is declared in `package.json` and `node_modules/.bin/react-doctor` exists (`version: latest`, the default), it runs `bun run react-doctor . --json …` inside the project. Without an installed dependency it would fall back to `bunx <spec>` from the registry. So the workflow installs with Bun first and the Action runs the pinned version. The Action's own defaults are `blocking: none` (advisory) and `scope: changed` (PR-introduced findings only; full project on non-PR events). A pull request that changes no React-eligible file (`.tsx`/`.jsx`) is skipped: no comment, commit status "Skipped". Fork pull requests get a read-only `GITHUB_TOKEN`, so comments and status are skipped with a warning while the scan still runs. The Action does not forward `--no-telemetry`/`--no-score`. `REACT_DOCTOR_NO_TELEMETRY=1` is honored by the CLI but only disables crash/usage telemetry: with it set, a scan still calls the hosted score API and prints a share URL (verified locally during implementation). The config key `noScore: true` in `doctor.config.ts` is what skips the score API, the share URL and crash reporting on every scan of the repo, the Action's included; the comment and status then show counts only.
2. **React Compiler cleanup rules are not actionable at react-doctor 0.9.23 (the latest release).** `ReactDoctorConfig` has no `capabilities` field — the earlier spec and `docs/agents/commands.md` are wrong on that point. The compiler-gated diagnostics load only when the compiler is *detected*: a `react-compiler-runtime` dependency, a `package.json#babel` entry, or a Next/Babel/Vite/Rsbuild/Rspack/Expo config with `reactCompiler` enabled. `Bun.build`'s `reactCompiler: true` in `scripts/build.ts` is none of these. On top of that, `react-doctor/react-compiler-no-manual-memoization` is retired upstream in 0.9.23 (opt-in, off by default: "Compiler availability does not prove that existing manual memoization is redundant"), and `frontend/` contains no `useMemo`, `useCallback` or `memo` call anyway. Nothing to enable; the docs get corrected and the item is revisited when `react-doctor` is bumped.
3. **The runtime image needs the Prisma CLI and cannot run lifecycle scripts.** The container command is `bun run db:deploy && bun run backend/server.ts`, and `db:deploy` is `prisma migrate deploy` — the `prisma` CLI, today a devDependency. A production-only install therefore requires `prisma` in `dependencies` (it is already shipped in today's image, so no size regression). The postinstall (`scripts/install-hooks.sh`, `bun run setup-env`, `bun run db:generate`) is meaningless and partly impossible in a production install, so that stage runs with `--ignore-scripts`: the generated Prisma client (`prisma/generated`) is copied from the build stage, and the Lightpanda binary is already downloaded explicitly there because its postinstall is unreliable. The production server serves `dist/` through a `fetch` handler (`serveDistFile`), not through `Bun.serve` static routes, so the `bunfig.toml` `[serve.static]` plugin (`bun-plugin-tailwind`, a devDependency) is not loaded at boot — the boot smoke test pins this.

## Approaches considered

### GitHub Action

| | A — separate advisory workflow with a Bun install (chosen) | B — same workflow, Action installs a pinned copy itself | C — a step inside the `check` job of `ci.yml` |
|---|---|---|---|
| What | `.github/workflows/react-doctor.yml`: Bun setup, `bun install --frozen-lockfile --ignore-scripts`, then `millionco/react-doctor@v2` with `blocking: none`. | Same workflow without the Bun steps; `version: 0.9.23` so the Action installs that version into its own cached toolchain (via npm, inside the Action). | Add the Action step to the existing `check` job after its `bun install`. |
| Trades off | One version source (`package.json` + lockfile); visible toolchain is Bun only; costs a second `bun install` per pull request (no scripts, so no Prisma generate or browser download) and about 20–40 s on a `ubuntu-latest` runner. | No install step, but the pin lives in two places (`package.json` and the workflow) and can drift; npm runs in CI inside the Action. | Reuses the existing install, but the strict gate job gains `fetch-depth: 0`, write permissions and comment steps; a workflow-only change to the review UX then edits the gate, and `cancel-in-progress` semantics would apply to the gate. |

### Docker runtime stage

| | A — `prod-deps` stage, Prisma CLI moved to `dependencies` (chosen) | B — `bun prune` on the build stage's `node_modules` | C — no Prisma CLI in the image |
|---|---|---|---|
| What | New stage `prod-deps` running `bun install --frozen-lockfile --omit dev --ignore-scripts`; the runtime stage copies `node_modules` from it. `prisma` moves from `devDependencies` to `dependencies`. | Copy the build stage's `node_modules` and run `bun prune --omit dev` in the runtime stage. | Keep `prisma` a devDependency; generate the migration SQL at build time and apply it at boot with `bun:sqlite`. |
| Trades off | Standard multi-stage shape; the final image holds one clean `node_modules`. Cost: the Prisma CLI stays in the image (~220 MB of the remaining 349 MB). | Same result, but the pruned tree is produced by deleting from a copy; it only saves space if done in its own stage, which is then approach A with extra copying. | Smallest image (~130 MB), but boot migrations lose `prisma migrate deploy`'s bookkeeping (`_prisma_migrations`, applied-once semantics) — new code to write and verify. Left for later. |

## Decisions

### Workflow

`.github/workflows/react-doctor.yml`, exactly:

```yaml
# React Doctor PR review: a sticky summary comment, inline review comments and
# a commit status for the findings a pull request introduced. Advisory by design
# (blocking: none) — the strict gate is `bun run test:check` in the `check` job of
# ci.yml. Runs the react-doctor version pinned in package.json, so dependencies
# are installed first (the action detects bun.lock and runs the installed
# binary through `bun run react-doctor`).
name: React Doctor

on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]

permissions:
  contents: read
  pull-requests: write # inline review comments
  issues: write # sticky summary comment
  statuses: write # commit status with the finding counts

concurrency:
  group: react-doctor-${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  react-doctor:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          # Full history so the action can diff the PR against its base branch
          # and report only the findings this PR introduced.
          fetch-depth: 0
      - uses: oven-sh/setup-bun@v2
        with:
          bun-version-file: .bun-version
      # Only the pinned react-doctor and its native bindings are needed;
      # postinstall (hooks, .env, Prisma client) is irrelevant for a lint scan.
      - run: bun install --frozen-lockfile --ignore-scripts
      - uses: millionco/react-doctor@v2
        env:
          # No crash/usage telemetry from the scan. The hosted score API and
          # share URL are off through `noScore: true` in doctor.config.ts, so
          # the comment and the status show finding counts only.
          REACT_DOCTOR_NO_TELEMETRY: '1'
        with:
          blocking: none
          # No "all clean" comment on every PR. An existing comment is still
          # updated after a fix.
          comment-on-clean: false
```

`ci.yml` is unchanged. The Action is not a required check.

- `doctor.config.ts`: `noScore: true` (with a comment) — skips the hosted score API, the share URL and crash reporting for every scan, which is what keeps the Action's flagless run offline; `REACT_DOCTOR_NO_TELEMETRY=1` in the workflow only adds the telemetry off-switch.

### Docker

- `package.json`: `prisma` moves from `devDependencies` to `dependencies` (same `"7"` spec); `bun install` updates `bun.lock` in the same commit.
- `Dockerfile`: a `prod-deps` stage between the build and runtime stages; the runtime stage's first copy becomes `COPY --from=prod-deps /app/node_modules ./node_modules`. Everything else in the file is unchanged.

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

### Documentation

- `docs/agents/commands.md`, React Doctor section: the "Not enabled" paragraph is replaced by a description of the workflow (advisory, pinned version via Bun install, offline, skipped for pull requests without React-eligible files, no comments on fork pull requests, clean scans post no comment) and a corrected "Not enabled" paragraph for the React Compiler cleanup rules (no config switch at 0.9.23, detection-based, rule retired upstream, revisit on version bump, never fake detection).
- `docs/agents/deployment.md`, Image bullet: describes the `prod-deps` stage and why `prisma` is a runtime dependency.
- `docs/superpowers/README.md`: index rows for this spec and its plan.

### Dropped

React Compiler cleanup rules. Nothing is enabled; the reason is recorded in the docs. An upstream request for detecting `Bun.build`'s `reactCompiler` (or a config override) is worth filing with `millionco/react-doctor`; it is outside this repo.

## Acceptance criteria

- The pull request that adds the workflow passes the `react-doctor` job with the scan skipped (no React-eligible file changed: no comment, commit status "Skipped") and the `check` job unchanged.
- A probe commit adding an error-severity finding (an `<img>` without `alt`) makes the Action post a sticky comment and an inline review comment for that line while its job stays green, and makes the `check` job fail; removing the probe updates the sticky comment and clears the inline comments.
- In the Action run the toolchain-cache steps are skipped (the installed, pinned `react-doctor` was used), and the output carries no score or share URL.
- `docker build` succeeds; the image's `node_modules` has no `react-doctor`, `typescript` or `knip`, keeps `node_modules/.bin/prisma` and the Lightpanda binary, and is materially smaller than the build stage's install (expected around 126 top-level packages instead of 245).
- A container from the image applies both migrations on a fresh database, logs `mino-starter on http://localhost:3000`, answers `GET /` with 200 for a browser user agent and for `Googlebot` (prerender through Lightpanda).
- `bun install --frozen-lockfile` passes with the updated lockfile; `bun run test:check` passes after both tasks.
- The first deploy to Fly after the merge boots (the `deploy` job runs on push to `main`); a boot failure is rolled back with `flyctl releases`.

## Left to the implementer

- The smoke-test commands and environment values (Task 2), the probe file and the pull-request bookkeeping (Task 1), commit messages and index-row wording — all in the plan.

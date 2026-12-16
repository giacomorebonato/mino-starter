# React Doctor design

## Goal

Add [React Doctor](https://react.doctor) (`react-doctor`) so React-specific issues get **caught** by the existing pre-merge gate and **fixed** by agents working in this repo.

## Why

Most code here is written by coding agents (see `AGENTS.md`). `bun lint` covers generic JS/TS, React Hooks, and a few accessibility rules, but not React-specific state/effect, performance, architecture, or most a11y/security checks (the Biome-era diagnostics were never reproduced — `docs/agents/conventions.md`). React Doctor is a deterministic static analyzer for exactly that gap. A first scan of this repo (`react-doctor@0.9.23`, 49 files, ~2s warm) found 0 errors and 4 warnings, so the gate can start strict.

## Goals

- Every error-severity React Doctor finding fails `bun run test:check` — locally, on `pre-push` (lefthook), and in the CI `check` job. No new workflow, no second gate definition.
- Agents get a triage/fix workflow: a committed skill (`.agents/skills/react-doctor`) and an `AGENTS.md` line telling them to run the scan after React changes.
- Existing findings are fixed (or narrowly suppressed with a reason) so the gate starts at 0 errors, 0 warnings.

## Non-goals

- The official GitHub Action (`millionco/react-doctor@v2`: sticky PR comment, inline review comments, commit status). It can be layered on later without changing anything here; it would add a third-party action with write permissions and needs an extra `setup-bun` step for a Bun project.
- Running React Doctor rules inside `bun lint` via `oxlint-plugin-react-doctor`: Bun's built-in linter has no plugin loading.
- React Compiler cleanup rules (`react-doctor/react-compiler-no-manual-memoization` and friends). React Doctor enables them when it detects the compiler; it does not detect Bun.build's `reactCompiler: true`. Follow-up: set `capabilities: ["react-compiler"]` in `doctor.config.ts` once `docs/agents/react-compiler.md` stops being experimental.
- Runtime performance traces (`react-doctor scan <url>`), supply-chain scoring, switching E2E selectors from `getByPlaceholder` to `getByLabel`.

## Anti-goals

- A gate that fails for network reasons or on pre-existing findings unrelated to the change being merged.
- Two sources of truth for the gate (a CI-only step that differs from `test:check`).
- `npm`/`npx` anywhere in the repo, or per-agent skill directories (`.claude/`, `.cursor/`, …) written by `react-doctor install`.

## Constraints

- Bun only (runtime, package manager, `bunx` for one-off binary resolution). Never npm/pnpm/yarn.
- `bun run test:check` is the single pre-merge gate, shared by CI (`.github/workflows/ci.yml` → `bun run test:check`) and lefthook `pre-push`. Hooks stay in parity: `pre-commit` is unchanged.
- Knip fails on unused dependencies; it resolves `bunx <package>` in scripts as usage, so the new dependency needs no knip ignore.
- `doctor.config.ts` is type-checked (`tsconfig.json` includes `*.config.ts`), linted, and formatted like every other file.
- The Docker build runs `bun install --frozen-lockfile` and copies the whole `node_modules` into the image. It already ships every devDependency (knip, lefthook, Playwright, TypeScript); `react-doctor` adds about 745 transitive packages (the CLI, the oxlint native bindings and their platform variants). Accepted, same as the existing tooling. Follow-up: a `--omit dev` install for the runtime stage.
- React Doctor's defaults are tuned for interactive use: telemetry/score/share calls are on, and the Socket.dev supply-chain check is a network call on every full scan. The gate must be offline and deterministic.

## Approaches considered

| | A — gate inside `test:check` (chosen) | B — A plus the official GitHub Action | C — rules inside `bun lint` |
|---|---|---|---|
| What | `bun run doctor` runs a full scan with `blocking: error` as part of `test:check`; `doctor.config.ts` holds the gate semantics. | Same gate as A, plus `.github/workflows/react-doctor.yml` using `millionco/react-doctor@v2` for PR comments. | Load `oxlint-plugin-react-doctor` into `bun lint`. |
| Trades off | One gate, one definition, no third-party code in CI, no write-permission tokens. No PR comments: findings are read in the CI log or locally. | Nicer PR UX for the "fix" half. Costs: third-party action with `pull-requests`/`issues`/`statuses: write`, an extra `oven-sh/setup-bun` step (the action's install path assumes Node package managers), two scans per PR, and the PR-only "introduced by this PR" scope still leaves A as the strict gate. | Not possible: Bun's linter cannot load plugins. A standalone `oxlint` binary would mean a second linter to configure and keep in sync. |

A is chosen because the repo is small and already clean, the CI is deliberately minimal, and B can be added later without redoing A.

Dependency delivery: `react-doctor` is a pinned devDependency (`0.9.23`, exact, like the other tooling) rather than `bunx react-doctor@0.9.23` at run time. That gives a lockfile-reproducible gate, a typed `doctor.config.ts` (`defineConfig` from `react-doctor/api`), and a version-matched skill to vendor. The cost is the Docker image size noted above.

Agent skill: `react-doctor install` is not used. Its dry run reports per-agent directories for ten agents, a `lefthook.yml` edit, and a new workflow — all against this repo's rules. Instead the skill shipped inside the pinned package (`node_modules/react-doctor/dist/skills/react-doctor/`: `SKILL.md`, `references/explain.md`) is vendored into `.agents/skills/react-doctor/` (whitelisted in `.gitignore` next to `project-structure/`) with `npx react-doctor@latest` replaced by `bunx react-doctor`. Pi, Claude Code and other agents discover `.agents/skills/`; the skill's triage playbook is fetched from react.doctor at run time, so the vendored copy stays small. Adding the skill through `apm.yml` was rejected: APM cannot pin a version, regenerates files on install (the `npx` → `bunx` edit would be lost), and the lockfile is unrelated to the `react-doctor` package version.

## Configuration

### `package.json`

- `devDependencies`: `"react-doctor": "0.9.23"`
- Scripts:

```json
"doctor": "bunx react-doctor --no-telemetry .",
"test:check": "bun lint && bun fmt && bun check && bun run doctor && bun run knip && bun run test --parallel"
```

`bunx` resolves the installed binary from `node_modules/.bin` and runs it with Node when available (the runner react-doctor is built for; CI's `ubuntu-latest` and local machines have it). `--no-telemetry` also skips the score/share network calls, which keeps the gate offline and the output a plain summary.

### `doctor.config.ts`

```ts
import { defineConfig } from 'react-doctor/api'

export default defineConfig({
	// Full scan of the repo; any error-severity finding exits non-zero.
	blocking: 'error',
	// Socket.dev dependency scoring is a network call on every full scan. Keep the
	// gate offline and deterministic; opt in ad hoc with `bunx react-doctor --supply-chain`.
	supplyChain: { enabled: false },
})
```

The scan root is the repo root (`.`). The Bun fullstack server is one project; React Doctor reports `framework: unknown` but applies its React rules to `frontend/` and its security rules to `backend/` (useful signal, see the first finding below). Warning-severity findings never fail the gate; they stay visible in the summary line.

Tuning rules follows React Doctor's "narrowest control" guidance: inline `react-doctor-disable-next-line` with a reason for a single site, `ignore.overrides` for one file, `ignore.rules` only when a rule does not apply to the project at all — each with a comment in `doctor.config.ts`.

### Findings fixed by this change

1. `frontend/components/note-form.tsx:49,61` — `react-doctor/no-placeholder-only-field` (warning). Placeholder text is the only label for `title` and `content`. Fix: a visible `<label className="label" htmlFor="…">` plus the matching `id` on each field (daisyUI `label`). Placeholders stay — `e2e/notes.spec.ts` selects by placeholder, and the rule allows placeholders as examples. `frontend/components/auth-form.tsx` has the same placeholder-only fields; the rule cannot see them because the placeholder is a dynamic expression. It gets the same fix for consistency.
2. `backend/server.ts:183` — `react-doctor/untrusted-redirect-following` (warning) on the tailnet loopback proxy's `fetch(url, req)`. False positive: the host is replaced with the configured `dnsName` two lines above; only path and query come from the request. Fix: a reason comment plus `react-doctor-disable-next-line react-doctor/untrusted-redirect-following`. `redirect: "manual"` would change proxy behaviour (redirects would no longer be followed on the client's behalf), so it is not used.
3. `backend/server.ts:167` — the same rule fires on the JSDoc comment that quotes `fetch(url, req)`. Fix: reword the comment so it no longer contains that call shape.

## Documentation

- `docs/agents/commands.md`: `bun run doctor` in the scripts list, React Doctor section (what it checks, gate semantics, triage commands, rule tuning, skill refresh recipe, Node note, follow-ups).
- `AGENTS.md`: one command line so agents run the scan after React changes.
- `docs/agents/conventions.md`: lint paragraph mentions React Doctor and the suppression rule.
- `README.md`: tool list gains `bun run doctor`; the stale `bun run check` gate name becomes `bun run test:check` (the actual script).
- `docs/superpowers/README.md`: index rows for this spec and its plan.

## Acceptance criteria

- `bun install` adds `react-doctor@0.9.23`; `bun.lock` is updated.
- `bun run doctor` exits 0 and reports `0 errors • 0 warnings` on a clean tree.
- A file with an error-severity finding (for example an `<img>` without `alt`) makes `bun run doctor` exit 1 and therefore fails `bun run test:check`, `pre-push` and CI.
- The scan runs without network access (telemetry and supply-chain checks off).
- `bun lint`, `bun run format:check`, `bun check`, `bun run knip` and `bun run test` pass with the new file and dependency.
- Unit and E2E tests pass after the form changes (`bun run check:full`).
- Agents can find the workflow: `AGENTS.md` line, `.agents/skills/react-doctor/` skill, `docs/agents/commands.md`.

# Scripts, Env Vars, Git Hooks, Tooling

## Scripts

`package.json` is the source of truth. The non-obvious ones:

- `bun run dev` — dev server with HMR (`bun --hot backend/server.ts`)
- `bun run build` — production bundle via `scripts/build.ts` (`Bun.build` with `check: true`), React Compiler enabled — see [react-compiler.md](react-compiler.md) and [conventions.md](conventions.md#build-internals)
- `bun run start` — production server (`NODE_ENV=production bun backend/server.ts`)
- `bun run test` — unit tests (`bun test backend shared frontend scripts`; co-located `__tests__/` next to each source)
- `bun check` — Bun’s built-in type checker
- `bun run test:e2e` — Playwright E2E
- `bun run test:e2e:ssr` — SSR E2E against the prod server (separate `playwright.ssr.config.ts`; clears its cache in `e2e/global-setup.ts`). The default `playwright.config.ts` ignores `ssr.spec.ts`
- `bun lint` — Bun built-in linter (verify-only); `bun run format:check` checks formatting
- `bun run doctor` — React Doctor scan of the whole repo (React correctness, performance, accessibility, security, maintainability); exits non-zero on any error-severity finding. Part of `test:check`.
- `bun run test:check` — pre-merge gate: lint + formatting + typecheck + React Doctor + knip + unit tests. Shared with CI and git hooks. Run **before claiming any work done**
- `bun run check:full` — `test:check` + Playwright E2E. Run before claiming UI/auth/route work done (E2E is intentionally excluded from `test:check` for speed)
- `bun lint --fix && bun fmt` — apply lint fixes and formatting
- `bun run bootstrap` — fresh-clone/worktree setup (deps + .env creation + migrations + APM skills/MCP + Prisma client + git hooks); idempotent
- `bun run setup-env` — creates `.env` from `.env.example` with a random `BETTER_AUTH_SECRET` and applies migrations when missing; no-op when `.env` exists or `DATABASE_URL` is already set (CI/Docker/prod). Runs from `postinstall` too
- `bun run premerge` — `test:check`, then fast-forward current branch → main and push
- `bun run db:migrate` — `prisma migrate dev && prisma generate` (v7: `migrate dev` no longer auto-generates the client) — see [prisma.md](prisma.md)
- `bun run db:reset` — `prisma migrate reset`

`postinstall` runs `bash scripts/install-hooks.sh` (installs lefthook hooks, skips outside git), `bun run setup-env`, then `bun run db:generate`. `bun run db:generate` and `bun run db:deploy` also run Prisma under Bun.

`bunfig.toml` disables automatic peer installation to prevent the Tailwind plugin from installing another Bun runtime. Declare required peer dependencies explicitly. If an existing install still has an older `node_modules/.bin/bun`, run `bun prune --omit peer` to remove stale peer packages; `bun install` alone can leave them in place. TypeScript stays installed for tRPC’s peer requirement and editor support; `@types/bun` supplies Node types.

## Env vars

`.env.example` is the source of truth. Highlights:

- `DATABASE_URL` — `file:./dev.db` (dev), `file:./test.db` (E2E test DB), `file:/data/prod.db` (prod)
- `BETTER_AUTH_SECRET` — random, e.g. `openssl rand -base64 32`
- `BETTER_AUTH_URL` — e.g. `http://localhost:3000` (dev) / `https://mino-starter.fly.dev` (prod)
- SSR prerender (optional, prod-only): `SSR_CACHE_DIR`, `LIGHTPANDA_EXECUTABLE_PATH` — see [bot-ssr.md](bot-ssr.md)

## Git hooks

`lefthook.yml` defines the hooks; `scripts/install-hooks.sh` (run from `postinstall` and `bootstrap`) installs them into `.git/hooks`, migrating off the old `core.hooksPath = .githooks` setup. `pre-commit` runs lint + format check + typecheck (piped — first failure stops the rest). `pre-push` runs `bun run test:check`. `post-checkout` bootstraps fresh checkouts: git passes the null ref as `$1` for a new worktree or clone, and the hook script runs `bun run bootstrap`, which creates `.env` and applies migrations. When lefthook's binary is not resolvable in a brand-new worktree the hook skips silently — the `postinstall` net and the T3 worktree setup script cover the same ground. Bypass with `--no-verify` only when intentionally breaking the gate.

## Knip

Knip runs in CI and inside `bun run test:check`; it **fails** on unused dependencies, files, or exports. Run it after any file add/move.

## React Doctor

[`react-doctor`](https://react.doctor) is a deterministic React analyzer (state/effect correctness, performance, accessibility, security, maintainability). Bun lint has no equivalent React rules; the scan closes that gap. Installed as a pinned devDependency (`react-doctor`), run with `bunx` so the lockfile-resolved binary is used.

Gate: full scan of the repo, `blocking: 'error'` — set in `doctor.config.ts` (via `defineConfig` from `react-doctor/api`), the only place gate semantics live. Warning-severity findings are reported but never fail the gate. `--no-telemetry` in the `doctor` script also skips the score/share network calls. Socket.dev supply-chain scoring is off in config (it is a network call on every full scan); opt in ad hoc with `bunx react-doctor --supply-chain`.

Triage commands:

- `bunx react-doctor --verbose .` — every finding with file:line
- `bunx react-doctor --scope changed --base main .` — findings a branch introduced
- `bunx react-doctor why <file>:<line>` — explain/suppression state of one diagnostic
- `bunx react-doctor rules explain react-doctor/<rule>`, `bunx react-doctor rules list` — rule docs and the effective rule set

Tuning follows React Doctor's "narrowest control": inline `// react-doctor-disable-next-line react-doctor/<rule>` with a reason comment above it for a single site; `doctor.config.ts#ignore.overrides` (with a comment) for one file; `ignore.rules` only for a rule that does not apply to the project at all. Each config entry carries a comment. Never lower `blocking` or widen ignores to make a failure go away.

Findings in `backend/` are expected: the security rules apply to server code too.

### Agent skill

`.agents/skills/react-doctor/` is a vendored copy of the skill shipped in the pinned package (`node_modules/react-doctor/dist/skills/react-doctor/`); agents that read `.agents/skills/` load it (triage → fix → validate loop; the full playbook is fetched from react.doctor at run time). It was vendored instead of running `react-doctor install`, which writes per-agent directories, edits `lefthook.yml`, and adds a workflow.

Refresh after bumping `react-doctor` (keep the `npx react-doctor@latest` → `bunx react-doctor` replacement in the new copy):

```bash
rm -rf .agents/skills/react-doctor && mkdir -p .agents/skills/react-doctor && cp -R node_modules/react-doctor/dist/skills/react-doctor/. .agents/skills/react-doctor/
# then replace every `npx react-doctor@latest` with `bunx react-doctor` and commit
```

Pull-request reviews: `.github/workflows/react-doctor.yml` runs the official GitHub Action (`millionco/react-doctor@v2`) on every pull request. It installs dependencies with Bun (`bun install --frozen-lockfile --ignore-scripts`), so the Action runs the `react-doctor` version pinned in `package.json` (it detects `bun.lock` and runs the installed binary through `bun run react-doctor`) and reports only the findings a pull request introduced: one sticky summary comment, inline review comments on the changed lines, and a commit status with the error and warning counts. It is advisory (`blocking: none`) and never fails — the strict gate stays `bun run test:check` in the `check` job of `ci.yml`. It is offline like the gate: `noScore: true` in `doctor.config.ts` skips the hosted score API and the share URL on every scan (the workflow also sets `REACT_DOCTOR_NO_TELEMETRY=1`, which disables crash/usage telemetry but by itself still leaves the score call on), so the comment and the status show counts, not a score. Clean scans post no comment (`comment-on-clean: false`); an existing comment is updated after a fix. A pull request that changes no React-eligible file (`.tsx`/`.jsx`) is skipped: no comment, status "Skipped". Fork pull requests get a read-only token, so they get no comment or status while the scan still runs.

Not enabled: React Compiler cleanup rules. `react-doctor` 0.9.23 has no config switch for them — the compiler-gated diagnostics load only when the compiler is detected through a Babel/Vite/Next/Rsbuild/Rspack/Expo configuration or a `react-compiler-runtime` dependency, none of which a `Bun.build` project has, and `react-doctor/react-compiler-no-manual-memoization` is retired upstream (opt-in, off by default). Revisit when bumping `react-doctor` (skill refresh recipe above); never fake detection with an unused dependency or a `package.json#babel` entry.

## Skills / MCP

`apm.yml` is the canonical list of skills + MCP servers (frontend-design, TanStack, daisyUI skills; Playwright, GitHub, Prisma, Context7 MCP). `bun run bootstrap` (or `apm install --only apm`) installs the skills. The MCP entries are declaration-only: no MCP-capable target is listed in `apm.yml`, so plain `apm install` exits 1 at the MCP gate — use `apm install --only apm`.

`.mcp.json` is a minimal hand-maintained fallback (Context7 only) for agents that read `.mcp.json` directly and do not understand APM; it is intentionally **not** kept in lockstep with `apm.yml` because some APM-managed servers need tokens/secrets not appropriate to ship in a starter. Do not hand-add token-gated servers to `.mcp.json`.

## TanStack Intent

`@tanstack/intent` surfaces version-matched skills that ship inside installed npm packages (`package.json#intent.skills` allowlist, currently `@tanstack/*` and `@trpc/*`). The managed `intent-skills` block at the top of `AGENTS.md` tells agents to run `intent list` / `intent load <package>#<skill>` before relevant work. Run it via `bun run intent list` — the plain `intent` bin is shadowed by `@tanstack/devtools` (bin name collision), so `bun run intent` wraps `bunx --no-install --package @tanstack/intent intent`. Update the allowlist with `npx @tanstack/intent@latest install --review`, then re-run `npx @tanstack/intent@latest install`.

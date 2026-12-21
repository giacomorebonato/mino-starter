# Bun AOT server design

**Status:** Proposed · **Date:** 2026-12-20 · **Approach picked in brainstorm:** "build + start + E2E gate"

## Intent

Bun 1.5 ships `bun compile` (experimental AOT compiler, <https://bun.com/docs/compiler/aot>): it turns the TypeScript entry point into one native executable with no JIT, no source parsing and no warm-up. The production server currently runs from source (`bun backend/server.ts`) with the full `node_modules` next to it. Two deployment facts make AOT worth adopting:

- Fly auto-stops the machine (`min_machines_running = 0`), so every wake pays a full process start. AOT starts measurably faster.
- The VM has 512 MB (`shared-cpu-1x`). AOT measurably lowers resident memory.

Goal: the production server is a `bun compile` binary that `bun run build` produces, `bun run start` runs, the Docker image ships, and the existing production E2E gate (`bun run test:e2e:ssr`) exercises — so AOT regressions are caught locally before they reach Fly.

## Goals

- `bun run build` emits the frontend bundle (unchanged) **and** `build/mino-server`, the AOT executable for `backend/server.ts`.
- `bun run start` runs that binary. `bun run start:source` keeps running from source as the fallback.
- `playwright.ssr.config.ts` keeps its command `bun run build && … bun run start`, so the SSR E2E gate now tests the binary with no config change.
- The Docker image runs the same binary; `bun run db:deploy` still runs first.
- `bun check --aot backend/server.ts` joins `bun run test:check`, so AOT-only type diagnostics fail the gate.
- Dev (`bun run dev`, `bun --hot backend/server.ts`) and the default `bun run test:e2e` (dev server) are untouched.

## Non-goals

- No `--trim`, `--aot-order`, `--asset dist`, `--aot-harden`, `--obfuscate` in this change. Measured: `--trim` saves 2 MB and strips `Intl.Locale`/`Intl.PluralRules` that the Prisma runtime reaches dynamically, so it needs `compile.trim.allow=intl`; not worth the risk yet. `--aot-order` only records on Linux, so it belongs to the Docker build stage if ever. `--aot-harden` costs 1.7–5×; the default proof checks stay on.
- No slimming of the runtime `node_modules`: Prisma CLI is still needed at boot for migrations.
- No `bun test --aot` (compiles every test and `bun:test` mock, nothing cached; separate spike).
- No dev/prod entry split: removing the dev-only `import('../frontend/index.html')` from the compiled entry changes the binary size by 0 bytes (measured), so `backend/server.ts` stays as is.
- No perf tuning of AOT slow paths (`--explain` lists property reads in `handleApi`, `sanitizePathname`, prerender `handle`, `notes.ts`); follow-up.

## Anti-goals (would make this a failure)

- The binary lands inside `dist/`, which `serveDistFile` serves statically at `/<file>` — a downloadable server binary.
- Secrets or env values get baked into the executable. Env stays runtime; only the `.env` *file loading* is baked as a runtime flag.
- `bun run build` becomes unusable for the frontend alone when the AOT step fails on a future Bun. An env switch skips the server compile.
- Dev, the dev E2E suite, or the Fly deploy flow regress.

## Constraints

- Bun only (AGENTS.md). `bun compile` is a Bun CLI command; `scripts/build.ts` calls it the same way it already calls `bun run scripts/prod-css.ts`.
- Output path `build/mino-server` (relative to repo root, next to `dist/`). `build/` is gitignored. Nothing else writes there.
- Compile flags: `backend/server.ts --outfile build/mino-server --compile-exec-argv=--env-file=.env`. The baked `--env-file=.env` restores the `.env` auto-load that `bun backend/server.ts` had and the binary otherwise lacks (measured: binary ignored `PORT` from `.env`; with the flag it read it; a missing `.env` is tolerated, which is the Docker case). Inline env still wins over `.env`, exactly like today — `e2e/e2e-app.ts` relies on that for `PORT`.
- `NODE_ENV` is not baked: `bun compile` defaults the runtime to `production` and the Dockerfile sets it anyway; `start` keeps setting it like before.
- `SERVER_AOT=0 bun run build` skips the server compile (same shape as `REACT_COMPILER=0`). `bun run start` then stops with a message naming `bun run build` and `bun run start:source`; `start:source` is the documented fallback while the AOT step is off.
- Type errors stop `bun compile` (exit 1, no binary). The repo is clean today (evidence), and `bun check` already gates the same files; `check:aot` adds the AOT-only diagnostics.
- Compile runs for the platform it builds on. The Docker build stage already runs Bun under the Fly builder, so the executable matches the deploy target exactly like the Prisma-generated client does today.
- Build-time cost: ~3 s for this codebase, nothing cached. Acceptable; it runs inside `bun run build`, which the E2E gate and Docker already run.

## Approaches considered

1. **Docker only.** Compile in the Docker build stage, run the binary in the image, keep local `start` on source. Smallest diff, but nothing local ever runs the binary, so an AOT-only regression first shows up on Fly.
2. **Build + start + E2E gate (chosen).** `bun run build` compiles the server; `bun run start` runs it; the existing `test:e2e:ssr` gate chains `build` → `start`, so it tests the binary locally and in CI with no config change; Docker ships the same artifact; `bun check --aot` joins `test:check`. One artifact, tested where it is cheap to test.
3. **2 + `bun test --aot`.** Also compiles the unit tests and their `bun:test` mocks. Unknown interplay with `mock.module`/`mock()`, uncached compile of every test file, and the plan should not depend on an unverified feature. Spike separately.

## Design

- `scripts/build.ts`: after the frontend build and `prod-css.ts`, run `bun compile` with the flags above unless `SERVER_AOT=0`. Fail the build when the compile exits non-zero (print its output). Print `build/mino-server` + size on success.
- `package.json` scripts:
  - `"start"`: guard, then `exec ./build/mino-server`. Guard form (Bun shell hands this to bash): `if [ -x build/mino-server ]; then exec ./build/mino-server; else echo 'build/mino-server missing — run: bun run build (or bun run start:source)' >&2; exit 1; fi`.
  - `"start:source"`: `NODE_ENV=production bun backend/server.ts` (what `start` is today).
  - `"check:aot"`: `bun check --aot backend/server.ts`; `test:check` runs it after `bun check`.
- `.gitignore`: `build/`.
- `Dockerfile`: build stage unchanged (`bun run build` now also compiles). Runtime stage adds `COPY --from=build /app/build ./build`; CMD becomes `bun run db:deploy && ./build/mino-server`. Everything else stays, including `node_modules` (Prisma CLI) and `dist/` (served from disk, as today).
- Docs: `docs/agents/commands.md` (build/start/start:source/check:aot), `docs/agents/deployment.md` (image runs the AOT binary), `docs/superpowers/README.md` rows.

## Evidence (dry run 2026-12-20, Bun 1.5.0 macOS arm64, repo unchanged)

| Check | Result |
|---|---|
| `bun check --aot backend/server.ts` | pass, 3 s, 678 files; two warnings are tRPC's `Symbol.dispose` polyfill assignment, dead on Bun 1.5 |
| `bun compile backend/server.ts` | 3 s, exit 0, 88.6 MB binary (empty-program baseline 53 MB) |
| Startup + routes | listens in ~50 ms; `/` 200, SPA fallback 200, unknown `/api/*` 404 |
| Full stack | better-auth sign-up → session cookie → tRPC `notes.create` / `notes.list` through Prisma + `bun:sqlite`: OK, 0 server errors |
| Max RSS after warm-up requests | ~41 MB (AOT) vs ~70 MB (`bun backend/server.ts`) |
| `.env` | ignored without the flag; read with `--compile-exec-argv=--env-file=.env`; missing file tolerated |
| Dev-only HTML import in entry | 0-byte size difference when removed |
| `--trim` | −2 MB; removes `Intl.Locale`/`Intl.PluralRules` reachable by Prisma runtime |
| `new Function` in better-auth / tRPC / Prisma / adapter | none; zod only on its opt-in jit path |
| `bun run ./binary` | parses the binary as JS and fails — hence the `exec` guard form, not `bun run` |

## Left to the builder

- Exact log lines from `scripts/build.ts`.
- Wording of the docs updates.

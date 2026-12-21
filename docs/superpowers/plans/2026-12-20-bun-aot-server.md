# Bun AOT server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the production server a `bun compile` (Bun 1.5 AOT) executable that `bun run build` produces, `bun run start` runs, the Docker image ships, the existing production E2E gate exercises, and `bun check --aot` guards in `test:check` — with dev and the dev E2E suite untouched.

**Architecture:** `scripts/build.ts` gains a second step after the frontend bundle: it shells out to `bun compile backend/server.ts` and writes `build/mino-server`, a native executable with `.env` loading baked in as a Bun runtime flag. `bun run start` execs that binary behind an existence guard; `bun run start:source` keeps the old source-run path as the fallback; `SERVER_AOT=0` skips the compile step. The Docker runtime stage copies the binary and its CMD runs it after `prisma migrate deploy`; `playwright.ssr.config.ts` needs no change because it already chains `bun run build && … bun run start`.

**Tech Stack:** Bun 1.5.0 (`bun compile`, experimental), Bun shell for `package.json` scripts, Docker `oven/bun:1.5.0`, Fly.io, Playwright SSR config (existing), Prisma 7 CLI for boot migrations (unchanged).

**Spec:** `docs/superpowers/specs/2026-12-20-bun-aot-server-design.md`

## Global Constraints

- Bun only. Never npm/pnpm/yarn (AGENTS.md). No new dependencies.
- Server output path is exactly `build/mino-server` (repo root, next to `dist/`). `build/` is gitignored. The binary never lands in `dist/`, which `serveDistFile` serves statically.
- Compile invocation is exactly: `bun compile backend/server.ts --outfile build/mino-server --compile-exec-argv=--env-file=.env`. No `--trim`, `--aot-order`, `--asset`, `--aot-harden`, `--obfuscate`, `--target`.
- Nothing from the environment is baked into the binary; only the runtime flag `--env-file=.env` is. Inline env must keep winning over `.env` (E2E relies on it for `PORT`).
- `NODE_ENV` is set by the `start`/Dockerfile environment, never baked.
- Dev (`bun run dev`, `bun --hot backend/server.ts`), `backend/server.ts` itself, `playwright.config.ts`, `playwright.ssr.config.ts` and `e2e/` are not modified.
- Scripts in `scripts/**` use named exports (`import/no-default-export` is an error); `no-console` is off for `scripts/**`.
- Before claiming done: `bun run test:check` and `bun run test:e2e:ssr` both green.
- Do not commit `apm.lock.yaml` or other pre-existing unrelated modifications; `bun run premerge` requires a clean tree.

## Review Focus

1. `bun run start` with no binary prints a message naming `bun run build` and `bun run start:source`, exits 1, and starts nothing — pinned in Task 2, Step 3.
2. A stale `build/mino-server` from an earlier build must not survive `SERVER_AOT=0 bun run build`, or `start` would silently run old code — pinned in Task 1, Step 2 (`removeCompiledServer`) and Step 7.
3. Inline env (`PORT=3999 bun run start`) must win over the baked `.env` — pinned in Task 2, Step 5.
4. A compile failure after a successful frontend build must fail `bun run build` with a non-zero exit — pinned in Task 1, Step 2 (`compileServer` rejects).
5. The Docker runtime image must contain a binary built for the same platform as the image runs on, and it must start and answer — pinned in Task 4, Step 3.

---

### Task 1: Compile unit and `bun run build` integration

**Files:**
- Create: `scripts/aot-server.ts`
- Create: `scripts/__tests__/aot-server.test.ts`
- Modify: `scripts/build.ts:51-55` (after `bun run scripts/prod-css.ts`, before `build done`)
- Modify: `.gitignore:4` (after `dist/`)

**Interfaces:**
- Produces (`scripts/aot-server.ts`):
  - `export const AOT_OUTFILE = 'build/mino-server'`
  - `export function serverCompileArgs(): string[]` — `['compile', 'backend/server.ts', '--outfile', AOT_OUTFILE, '--compile-exec-argv=--env-file=.env']`
  - `export function aotEnabled(env: Record<string, string | undefined>): boolean` — `false` only when `env.SERVER_AOT === '0'`
  - `export async function compileServer(args: string[] = serverCompileArgs()): Promise<number>` — runs `process.execPath` with `args`, stdio inherited; rejects with `Error('bun compile failed with exit code <code>')` on non-zero exit; resolves with `AOT_OUTFILE`'s size in bytes
  - `export function removeCompiledServer(path: string = AOT_OUTFILE): void` — deletes `path` if present, no error when absent

- [ ] **Step 1: Write the failing tests**

`scripts/__tests__/aot-server.test.ts`:

```ts
import { expect, test } from 'bun:test'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
	AOT_OUTFILE,
	aotEnabled,
	compileServer,
	removeCompiledServer,
	serverCompileArgs,
} from '../aot-server'

test('serverCompileArgs pins the bun compile invocation', () => {
	expect(AOT_OUTFILE).toBe('build/mino-server')
	expect(serverCompileArgs()).toEqual([
		'compile',
		'backend/server.ts',
		'--outfile',
		'build/mino-server',
		'--compile-exec-argv=--env-file=.env',
	])
})

test('aotEnabled is on unless SERVER_AOT=0', () => {
	expect(aotEnabled({})).toBe(true)
	expect(aotEnabled({ SERVER_AOT: '1' })).toBe(true)
	expect(aotEnabled({ SERVER_AOT: '0' })).toBe(false)
})

test('compileServer rejects when bun compile exits non-zero', async () => {
	await expect(compileServer(['compile', 'does-not-exist.ts'])).rejects.toThrow(
		'bun compile failed with exit code',
	)
})

test('removeCompiledServer deletes an existing file and tolerates a missing one', () => {
	const dir = mkdtempSync(join(tmpdir(), 'aot-server-'))
	const file = join(dir, 'mino-server')
	removeCompiledServer(file)
	writeFileSync(file, 'x')
	removeCompiledServer(file)
	expect(existsSync(file)).toBe(false)
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `bun test scripts/__tests__/aot-server.test.ts`
Expected: FAIL — `Cannot find module '../aot-server'` (or the import names unresolved).

- [ ] **Step 3: Implement `scripts/aot-server.ts`**

Four exports with the signatures above. `compileServer` uses `Bun.spawnSync([process.execPath, ...args], { stdout: 'inherit', stderr: 'inherit' })` and reads the size with `await Bun.file(AOT_OUTFILE).stat()`. `removeCompiledServer` uses `rmSync(path, { force: true })` from `node:fs`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `bun test scripts/__tests__/aot-server.test.ts`
Expected: PASS, 4 tests. (`bun compile` prints two `TS100014` warnings from `@trpc/server` in the rejecting test's inherited stderr; they are the known `Symbol.dispose` polyfill lines and do not fail anything.)

- [ ] **Step 5: Wire the step into `scripts/build.ts`**

Import `AOT_OUTFILE`, `aotEnabled`, `compileServer`, `removeCompiledServer` from `./aot-server`. Between the `prod-css.ts` call and `console.log('build done')`:

- when `aotEnabled(process.env)`: `const sizeBytes = await compileServer()`, then log `server ${AOT_OUTFILE} ${(sizeBytes / 1048576).toFixed(1)} MB (bun compile)`.
- otherwise: `removeCompiledServer()` and log `server compile skipped (SERVER_AOT=0) — start with: bun run start:source`.

- [ ] **Step 6: Ignore the output directory**

Add `build/` to `.gitignore` on the line after `dist/`, with the comment `# bun compile server executable (scripts/aot-server.ts)`.

- [ ] **Step 7: Run the full build**

Run: `bun run build && test -x build/mino-server && ls -la build/ && git status --short`
Expected: exit 0; output contains `server build/mino-server <size> MB (bun compile)` and `build done`; `ls` lists one executable file; `git status` does not list `build/`.

- [ ] **Step 8: Verify the skip path removes a stale binary**

Run: `SERVER_AOT=0 bun run build && ls build/ 2>&1`
Expected: exit 0; output contains `server compile skipped (SERVER_AOT=0)`; `ls` reports `build/: No such file or directory` (or an empty directory) — no `mino-server` remains from Step 7.

- [ ] **Step 9: Lint, format, type-check, knip**

Run: `bun lint && bun fmt && bun check && bun run knip`
Expected: all exit 0 (knip resolves `scripts/aot-server.ts` through `scripts/build.ts`).

- [ ] **Step 10: Commit**

```bash
git add scripts/aot-server.ts scripts/__tests__/aot-server.test.ts scripts/build.ts .gitignore
git commit -m "feat: compile the server to a Bun AOT executable in bun run build"
```

---

### Task 2: `start`, `start:source`, `check:aot` scripts

**Files:**
- Modify: `package.json:11` (`start`), `package.json:18` (`test:check`); add `start:source` and `check:aot` adjacent to their siblings (alphabetical order as the file has it)

**Interfaces:**
- Consumes: `build/mino-server` from Task 1.
- Produces (used by Tasks 3, 4, 6 and by `playwright.ssr.config.ts`, which already runs `bun run start`):
  - `"start": "if [ -x build/mino-server ]; then exec ./build/mino-server; else echo 'build/mino-server missing — run: bun run build (or bun run start:source)' >&2; exit 1; fi"`
  - `"start:source": "NODE_ENV=production bun backend/server.ts"`
  - `"check:aot": "bun check --aot backend/server.ts"`
  - `"test:check": "bun lint && bun fmt && bun check && bun run check:aot && bun run doctor && bun run knip && bun run test --parallel"`

- [ ] **Step 1: Edit the scripts**

Set the four entries exactly as in Interfaces. Bun hands the `start` script to bash because of `[`/`exec`; `exec` replaces the shell so signals and the exit code reach `bun run` unchanged (verified on Bun 1.5.0).

- [ ] **Step 2: Run the AOT type gate**

Run: `bun run check:aot`
Expected: exit 0, `✓ No type errors`, two `TS100014` warnings from `@trpc/server` (known, non-fatal). `grep -n 'check:aot' package.json` shows it inside `test:check`.

- [ ] **Step 3: Verify the missing-binary guard**

Run: `bun run build && rm -f build/mino-server && bun run start; echo "exit=$?"`
Expected: stderr contains `build/mino-server missing — run: bun run build (or bun run start:source)`; `exit=1`; no `mino-starter on http://` line; nothing listens on port 3000 (`curl -s -o /dev/null http://localhost:3000/` fails).

- [ ] **Step 4: Verify `start` runs the binary**

Run:
```bash
bun run build
PORT=3999 bun run start > /tmp/start.log 2>&1 &
for i in $(seq 1 40); do curl -sf http://localhost:3999/ >/dev/null && break; sleep 0.25; done
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3999/
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3999/api/auth/ok
lsof -ti tcp:3999 | xargs kill
cat /tmp/start.log
```
Expected: `200`, `200`, log line `mino-starter on http://localhost:3999`. `lsof` kills whatever listens on the port because `exec` replaces the shell and the background `$!` is no longer the server's pid. (`api/auth/ok` is the better-auth health route E2E waits on.)

- [ ] **Step 5: Verify inline env wins over the baked `.env`**

The `PORT=3999` in Step 4 is the check: `.env` in this repo sets `PORT=3000`, and the binary logged `3999`. Expected: the Step 4 log says `3999`, not `3000`.

- [ ] **Step 6: Verify the fallback script**

Run:
```bash
PORT=3998 bun run start:source > /tmp/start-source.log 2>&1 &
for i in $(seq 1 60); do curl -sf http://localhost:3998/ >/dev/null && break; sleep 0.25; done
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3998/
lsof -ti tcp:3998 | xargs kill
head -1 /tmp/start-source.log
```
Expected: `200`, `mino-starter on http://localhost:3998`.

- [ ] **Step 7: Commit**

```bash
git add package.json
git commit -m "feat: run the AOT server executable from bun run start"
```

---

### Task 3: Compile in CI

**Files:**
- Modify: `.github/workflows/ci.yml:20-21` (`check` job)

**Interfaces:**
- Consumes: `bun run build` from Task 1 (now compiles the server on the runner's platform).

- [ ] **Step 1: Add the build step**

Insert `- run: bun run build` after `- run: bun run db:generate` and before `- run: bun run test:check` (indentation matches the sibling steps).

- [ ] **Step 2: Verify locally**

Run: `bun run build`
Expected: exit 0, `server build/mino-server <size> MB (bun compile)`.

- [ ] **Step 3: Commit**

```bash
git add .github/workflows/ci.yml
git commit -m "ci: compile the AOT server on every pull request"
```

The PR's `check` job log shows the `server build/mino-server … MB (bun compile)` line on Linux; that is the evidence for this task.

---

### Task 4: Docker image runs the executable

**Files:**
- Modify: `Dockerfile:27` (after `COPY --from=build /app/dist ./dist`), `Dockerfile:41` (CMD)
- Modify: `.dockerignore:2` (after `dist`)

**Interfaces:**
- Consumes: `build/mino-server` produced by `bun run build` in the build stage (unchanged build stage).

- [ ] **Step 1: Edit the Dockerfile**

Add `COPY --from=build /app/build ./build` after the `dist` COPY. Change CMD to `["sh", "-c", "bun run db:deploy && ./build/mino-server"]`. Leave every other COPY and ENV line as is (`node_modules` stays for the Prisma CLI; `dist/` stays because the binary serves it from disk).

- [ ] **Step 2: Keep local binaries out of the build context**

Add `build` to `.dockerignore` after `dist`.

- [ ] **Step 3: Build and smoke-test the image**

Run (several minutes: `bun install` runs in the build stage):
```bash
docker build -t mino-starter:aot . && docker run --rm -d --name mino-aot -p 3499:3000 \
  -e DATABASE_URL=file:./probe.db -e BETTER_AUTH_SECRET=probe-secret-that-is-long-enough-32ch \
  mino-starter:aot
for i in $(seq 1 60); do curl -sf http://localhost:3499/api/auth/ok >/dev/null && break; sleep 1; done
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3499/
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:3499/api/auth/ok
docker logs mino-aot 2>&1 | tail -3
docker rm -f mino-aot
```
Expected: `200`, `200`; logs end with `mino-starter on http://localhost:3000`. `DATABASE_URL` is overridden only because the local run has no `/data` volume.

- [ ] **Step 4: Commit**

```bash
git add Dockerfile .dockerignore
git commit -m "build: ship the AOT server executable in the Docker image"
```

---

### Task 5: Docs

**Files:**
- Modify: `docs/agents/commands.md:8-9` (`bun run build`, `bun run start`), add `bun run start:source` and `bun run check:aot` entries next to them
- Modify: `docs/agents/deployment.md:5` (Image bullet)
- Modify: `README.md:32-33`
- Modify: `docs/superpowers/README.md:18` (specs table), `:30` (plans table)

**Interfaces:**
- Consumes: everything from Tasks 1–4.

- [ ] **Step 1: Update the command docs**

`commands.md`: `bun run build` also compiles the server to `build/mino-server` with `bun compile` (Bun 1.5 AOT, experimental; `SERVER_AOT=0` skips it and removes any old binary); `bun run start` runs that executable and stops with a message when it is missing; `bun run start:source` runs from source as the fallback; `bun run check:aot` type-checks with the AOT compiler's diagnostics and is part of `test:check`. Mention that the executable loads `.env` because the build bakes `--env-file=.env` as a runtime flag, and that inline env still wins.

- [ ] **Step 2: Update the deployment doc**

`deployment.md` Image bullet: the runtime stage copies `build/mino-server` (built by `bun compile` in the build stage, same platform as the image), and the boot command is `bun run db:deploy && ./build/mino-server`; `backend/` and `shared/` are still copied because `prisma.config.ts` imports `backend/db/url.ts`; CI compiles on every PR.

- [ ] **Step 3: Update the README lines**

`README.md`: `bun run build` — production bundle + AOT server executable (`build/mino-server`); `bun run start` — production server (the AOT executable; `bun run start:source` runs from source).

- [ ] **Step 4: Register the spec and plan**

Add to both tables in `docs/superpowers/README.md`: `| 2026-12-20 | [Bun AOT server](specs/2026-12-20-bun-aot-server-design.md) | Approved |` and `| 2026-12-20 | [Bun AOT server](plans/2026-12-20-bun-aot-server.md) | Bun AOT server design |`.

- [ ] **Step 5: Commit**

```bash
git add docs/agents/commands.md docs/agents/deployment.md README.md docs/superpowers/README.md docs/superpowers/specs/2026-12-20-bun-aot-server-design.md docs/superpowers/plans/2026-12-20-bun-aot-server.md
git commit -m "docs: document the AOT server build, start and deploy flow"
```

---

### Task 6: Full gate

**Files:**
- Modify: `docs/superpowers/README.md:18` (spec status → `Implemented`)

**Interfaces:**
- Consumes: Tasks 1–5.

- [ ] **Step 1: Run the standard gate**

Run: `bun run test:check`
Expected: exit 0, including `check:aot` and the new unit tests.

- [ ] **Step 2: Run the production E2E gate against the executable**

Run: `bun run test:e2e:ssr`
Expected: all `ssr.spec.ts` tests pass. The webServer command is `bun run build && … bun run start`, so Playwright started `build/mino-server`.

- [ ] **Step 3: Confirm dev is untouched**

Run: `bun run test:e2e`
Expected: pass (dev server via `bun run backend/server.ts`, as before).

- [ ] **Step 4: Mark the spec implemented and commit**

Set the spec row status to `Implemented`.

```bash
git add docs/superpowers/README.md
git commit -m "docs: mark the Bun AOT server spec implemented"
```

- [ ] **Step 5: Deploy (user action)**

`flyctl deploy` builds the image on the Fly builder and runs the binary there; the machine log should show `mino-starter on http://localhost:3000` and `flyctl apps open` should serve `/` with 200. Out of the plan's automated scope; record the result in the PR.

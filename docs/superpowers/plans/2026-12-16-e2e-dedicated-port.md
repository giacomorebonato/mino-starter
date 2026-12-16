# E2E dedicated port Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Playwright E2E starts the app on a dedicated `E2E_PORT` (default 3100) and never reuses a server it did not start, so an occupied port 3000 can no longer make tests run against the wrong app.

**Architecture:** A shared `e2e/e2e-app.ts` owns the E2E port, origin, readiness URL and the `webServer` env prefix. Both Playwright configs import it and set `reuseExistingServer: false`. Docs describe the new env var.

**Tech Stack:** Bun, Playwright, better-auth (`/api/auth/ok` health route).

**Spec:** `docs/superpowers/specs/2026-12-16-e2e-dedicated-port-design.md`

## Global Constraints

- Bun only (runtime, runner, formatter, linter). Tabs, single quotes, no semicolons.
- TypeScript filenames kebab-case. Placement per `.agents/skills/project-structure/SKILL.md` (`e2e/` holds specs, global setup and this shared module).
- `knip` fails on unused files/exports: every export of `e2e/e2e-app.ts` is consumed by both Playwright configs.
- Auth base path `/api/auth`; tRPC endpoint `/api/trpc`.
- The `BETTER_AUTH_SECRET` in the `webServer` command is the existing test value, not a real secret. Move it verbatim; do not print it in logs or docs.
- Portless defaults 3000/3001/5173/8080/8000 are reserved for dev servers; `E2E_PORT` default 3100.

## Review Focus

- Foreign app on IPv4 loopback of `E2E_PORT` answering `/` with 200 but `/api/auth/ok` with 404 → run fails with a port-in-use error, never runs specs. (Task 1 step 5)
- Foreign app on the IPv6 wildcard of `E2E_PORT` only → Bun's wildcard bind fails → run fails loudly. (Task 1 step 5 covers the dual-stack case by binding `*`)
- `.env` carrying `PORT=3000` → the E2E server still binds `E2E_PORT` because the inline `PORT` wins. (Task 1 step 4)
- E2E run on a machine with Tailscale → `tailscale serve status` unchanged. (Task 1 step 6)
- `E2E_PORT` override → configs, auth URL and readiness URL follow the same value. (Task 1 step 4 re-run with `E2E_PORT=3199`)

---

### Task 1: Shared E2E app module + both Playwright configs

**Files:**
- Create: `e2e/e2e-app.ts`
- Modify: `playwright.config.ts`
- Modify: `playwright.ssr.config.ts`

**Interfaces:**
- Produces: `E2E_ORIGIN: string`, `E2E_READY_URL: string`, `e2eServerCommand(env: Record<string, string>, command: string): string` from `./e2e/e2e-app` (`E2E_PORT` stays module-private; knip flags unused exports).

- [ ] **Step 1: Write `e2e/e2e-app.ts`**

```ts
/** Port Playwright starts the app on. Never a portless default (3000, 3001, …). */
export const E2E_PORT = Number(process.env.E2E_PORT ?? 3100)
/** IPv4 loopback on purpose: readiness, requests and BETTER_AUTH_URL agree on one family. */
export const E2E_ORIGIN = `http://127.0.0.1:${E2E_PORT}`
/** better-auth health route; a foreign app 404s here and is never treated as ready. */
export const E2E_READY_URL = `${E2E_ORIGIN}/api/auth/ok`

const TEST_SECRET = '<existing test secret from playwright.config.ts>'

/**
 * Env prefix for `webServer.command`. `PORT` must be inline because Bun
 * auto-loads `.env` (dev default `PORT=3000`); inline env wins. The dev
 * tailnet mirror is off so tests never register `tailscale serve` entries.
 */
export function e2eServerCommand(
	env: Record<string, string>,
	command: string,
): string {
	const prefix = [
		`PORT=${E2E_PORT}`,
		'DATABASE_URL=file:./test.db',
		`BETTER_AUTH_SECRET='${TEST_SECRET}'`,
		`BETTER_AUTH_URL=${E2E_ORIGIN}`,
		'DEV_TAILSCALE=0',
		...Object.entries(env).map(([k, v]) => `${k}=${v}`),
	].join(' ')
	return `${prefix} ${command}`
}
```

- [ ] **Step 2: Rewrite both configs to use it**

`playwright.config.ts` keeps `testDir`, `testIgnore`, `globalSetup`; `use.baseURL = E2E_ORIGIN`; `webServer = { command: e2eServerCommand({ NODE_ENV: 'development' }, 'bun run backend/server.ts'), url: E2E_READY_URL, reuseExistingServer: false, timeout: 30000 }`.

`playwright.ssr.config.ts` keeps `testMatch: 'ssr.spec.ts'`, `globalSetup`, `timeout: 60000`; `use.baseURL = E2E_ORIGIN`; `webServer.command = \`bun run build && ${e2eServerCommand({ NODE_ENV: 'production', SSR_CACHE_DIR: '/tmp/mino-ssr-cache-e2e' }, 'bun run start')}\``, `url: E2E_READY_URL`, `reuseExistingServer: false`.

- [ ] **Step 3: Run `bun run test:e2e` (clean machine)**

Run: `bun run test:e2e`
Expected: all non-SSR specs pass; `lsof -nP -iTCP:3100 -sTCP:LISTEN` shows the Bun server during the run and nothing after.

- [ ] **Step 4: Foreign app on 3000**

Run: `bun -e "Bun.serve({ port: 3000, fetch: () => new Response('other app') })" &` then `bun run test:e2e`, then kill the listener.
Expected: pass; during the run `lsof -nP -iTCP:3000 -sTCP:LISTEN` shows only the foreign listener.

- [ ] **Step 5: Foreign app on the E2E port**

Run: `bun -e "Bun.serve({ port: 3100, fetch: () => new Response('other app') })" &` then `bun run test:e2e`, then kill the listener.
Expected: Playwright fails with a port/address-in-use error from `webServer`; zero specs run.

- [ ] **Step 6: `bun run test:e2e:ssr` passes; `tailscale serve status` unchanged**

- [ ] **Step 7: Commit**

```bash
git add e2e/e2e-app.ts playwright.config.ts playwright.ssr.config.ts
git commit -m "test: run Playwright E2E on a dedicated port without server reuse"
```

### Task 2: Empty `LIGHTPANDA_EXECUTABLE_PATH` breaks prerendering on fresh bootstraps

**Files:**
- Modify: `backend/ssr/request-from-browser.ts` (export `lightpandaBinary`, `??` → `||`)
- Test: `backend/ssr/__tests__/request-from-browser.test.ts`

- [ ] **Step 1: Write the failing test** — unset → default cached path; `''` → default cached path; explicit path honoured.
- [ ] **Step 2: Run it** — `bun test backend/ssr/__tests__/request-from-browser.test.ts` → FAIL (not exported).
- [ ] **Step 3: Fix `lightpandaBinary()`** — `process.env.LIGHTPANDA_EXECUTABLE_PATH || resolvePath(...)`; export it.
- [ ] **Step 4: Run it** → PASS (3).
- [ ] **Step 5: `bun run test:e2e:ssr` in a bootstrapped worktree** → PASS.
- [ ] **Step 6: Commit** — `fix: treat empty LIGHTPANDA_EXECUTABLE_PATH as unset so prerendering works on fresh bootstraps`

### Task 3: Docs

**Files:**
- Modify: `.env.example` (comment block above `BETTER_AUTH_URL`/`PORT`)
- Modify: `docs/agents/commands.md` (E2E script bullets, Env vars bullets)
- Modify: `README.md` (quick-start comment for `bun run dev`)
- Modify: `docs/superpowers/README.md` (spec + plan rows)

- [ ] **Step 1: Edit the four files** per the spec's Docs section.

- [ ] **Step 2: Verify formatting and links**

Run: `bun fmt && bun check`
Expected: clean.

- [ ] **Step 3: Commit**

```bash
git add .env.example docs/agents/commands.md README.md docs/superpowers
git commit -m "docs: describe E2E_PORT and the dev port conventions"
```

### Task 4: Full gate

- [ ] **Step 1:** Run `bun run test:check` → Expected: pass.
- [ ] **Step 2:** Run `bun run check:full` → Expected: pass (check + E2E).

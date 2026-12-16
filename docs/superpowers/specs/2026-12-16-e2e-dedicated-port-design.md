# E2E on a dedicated port, never reusing a foreign server

Date: 2026-12-16
Status: Approved (pending implementation)

## Context

Both Playwright configs hardcode `http://localhost:3000` for `baseURL`, `webServer.url`
and the `BETTER_AUTH_URL` of the `webServer` command, and set `reuseExistingServer:
!process.env.CI`. Port 3000 is a portless default reserved for short-lived dev servers,
and this laptop also runs long-lived services, so a collision is a matter of time.

The collision is **silent**, which is worse than a crash:

- A long-lived service bound the IPv4 loopback only (`127.0.0.1:3000`); Bun's dev server
  binds the wildcard (`*:3000`, reached as IPv6). Both listen on "3000" at once.
- Chromium and curl resolve `localhost` to IPv4 first, so Playwright's readiness probe
  got a 2xx/3xx from the other app and `reuseExistingServer: true` adopted it as "the
  server". Every spec then ran against the wrong app.

`lsof -iTCP:3000` reports both listeners, so the state is visible; nothing in the test
setup looked.

## Decision

- Playwright starts the app on a **dedicated, env-overridable port** (`E2E_PORT`,
  default `3100`) that no long-lived service and no portless default uses.
- The E2E origin is **IPv4 loopback** (`http://127.0.0.1:<E2E_PORT>`), not `localhost`,
  so readiness, requests and `BETTER_AUTH_URL` all agree on one address family.
- Playwright **never reuses a server it did not start** (`reuseExistingServer: false`).
  An occupied port fails the run loudly (`EADDRINUSE` from the server command) instead
  of silently testing whatever answered.
- Readiness is probed on an **app-specific endpoint** (`/api/auth/ok`, better-auth's
  health route) so a foreign app that 404s there is never treated as "ready".
- The E2E dev server **does not publish the dev tailnet mirror** (`DEV_TAILSCALE=0`):
  tests must not register `tailscale serve` entries on the machine running them.

## Design

### `e2e/e2e-app.ts` (new)

Single source of truth for both configs:

```ts
const E2E_PORT = Number(process.env.E2E_PORT ?? 3100)
export const E2E_ORIGIN = `http://127.0.0.1:${E2E_PORT}`
export const E2E_READY_URL = `${E2E_ORIGIN}/api/auth/ok`

/** Env prefix for the webServer command: port, test DB, auth URL, fixed test secret. */
export function e2eServerCommand(
	env: Record<string, string>,
	command: string,
): string
```

`e2eServerCommand` emits `PORT=<E2E_PORT> DATABASE_URL=file:./test.db BETTER_AUTH_SECRET=<test
secret> BETTER_AUTH_URL=<E2E_ORIGIN> DEV_TAILSCALE=0 <extra env> <command>`. `PORT` must be
in the inline env because Bun auto-loads `.env` (which carries `PORT=3000` for dev); an
inline env var wins over `.env`. The test secret is the value already hardcoded in both
configs (not a real secret); it moves here, once.

### `playwright.config.ts` / `playwright.ssr.config.ts`

```ts
use: { baseURL: E2E_ORIGIN }
webServer: {
	command: e2eServerCommand({ NODE_ENV: 'development' }, 'bun run backend/server.ts'),
	url: E2E_READY_URL,
	reuseExistingServer: false,
	timeout: 30000,
}
```

The SSR config keeps its `bun run build && …` prefix, `NODE_ENV=production` and
`SSR_CACHE_DIR`. Nothing else changes (`testDir`, `testIgnore`/`testMatch`,
`globalSetup`).

### `backend/ssr/request-from-browser.ts` (found while verifying)

`lightpandaBinary()` used `??`, and `.env.example` ships `LIGHTPANDA_EXECUTABLE_PATH=` with an
empty value. Bun auto-loads `.env`, so every fresh bootstrap (clone, worktree) ran
`execFileSync('')`, the prerender silently fell back to the raw SPA shell and
`test:e2e:ssr` failed. Fix: treat an empty value as unset (`||`) and export
`lightpandaBinary` for a co-located unit test.

### Docs

- `.env.example`: comment block explaining that `PORT`/`BETTER_AUTH_URL` are the
  portless dev defaults, that E2E ignores `PORT` and uses `E2E_PORT` (default 3100), and
  that `E2E_PORT` is a shell env override (Playwright does not read `.env`).
- `docs/agents/commands.md`: E2E scripts, `E2E_PORT`, the "foreign process on the E2E
  port fails the run" behaviour, and the `BETTER_AUTH_URL` note.
- `README.md` quick start: `bun run dev` prints the portless `*.localhost` URL.

## Verification

1. Foreign listener on `*:3000` (another app) → `bun run test:e2e` passes; the server
   under test listens on 3100.
2. Foreign listener on 3100 → `bun run test:e2e` fails with a port-in-use error from the
   server command; no spec runs against the foreign app.
3. `bun run test:e2e:ssr` passes on the same port.
4. `bun run test:check` passes (lint, fmt, check, doctor, knip, unit tests).
5. `tailscale serve status` unchanged by an E2E run.

## Out of scope

- Changing the dev server's port (`backend/server.ts` reads `PORT`; portless sets it).
- Changing the dev tailnet mirror.
- A custom Playwright `globalSetup` identity check (the readiness URL already
  distinguishes this app from non-better-auth apps; `reuseExistingServer: false` covers
  the rest).

/** Port Playwright starts the app on. Never a portless default (3000, 3001, …). */
const E2E_PORT = Number(process.env.E2E_PORT ?? 3100)
/** IPv4 loopback on purpose: readiness, requests and BETTER_AUTH_URL agree on one family. */
export const E2E_ORIGIN = `http://127.0.0.1:${E2E_PORT}`
/** better-auth health route; a foreign app 404s here and is never treated as ready. */
export const E2E_READY_URL = `${E2E_ORIGIN}/api/auth/ok`

/** Test-only value (same as before the move); not a real secret. */
const TEST_SECRET = 'ExNy8Q9ALAjH2BEc31RrQ+KNFG4K+KjprJexVc9Xw80='

/**
 * Env prefix for `webServer.command`. `PORT` must be inline because Bun
 * auto-loads `.env` (dev default `PORT=3000`); an inline env var wins. The
 * dev tailnet mirror stays off so tests never register `tailscale serve`
 * entries on the machine running them.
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

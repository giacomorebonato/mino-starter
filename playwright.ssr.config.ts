import { defineConfig } from '@playwright/test'

import { E2E_ORIGIN, E2E_READY_URL, e2eServerCommand } from './e2e/e2e-app'

export default defineConfig({
	testDir: './e2e',
	testMatch: 'ssr.spec.ts',
	globalSetup: './e2e/global-setup.ts',
	// Same dedicated port and no-reuse rule as playwright.config.ts.
	use: { baseURL: E2E_ORIGIN },
	webServer: {
		command: `bun run build && ${e2eServerCommand(
			{
				NODE_ENV: 'production',
				SSR_CACHE_DIR: '/tmp/mino-ssr-cache-e2e',
			},
			'bun run start',
		)}`,
		url: E2E_READY_URL,
		reuseExistingServer: false,
		timeout: 60000,
	},
})

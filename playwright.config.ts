import { defineConfig } from '@playwright/test'

import { E2E_ORIGIN, E2E_READY_URL, e2eServerCommand } from './e2e/e2e-app'

export default defineConfig({
	testDir: './e2e',
	testIgnore: /ssr\.spec\.ts$/,
	globalSetup: './e2e/global-setup.ts',
	// Dedicated port, IPv4 loopback, never a server the tests did not start:
	// a process already on E2E_PORT fails the run instead of being tested.
	use: { baseURL: E2E_ORIGIN },
	webServer: {
		command: e2eServerCommand(
			{ NODE_ENV: 'development' },
			'bun run backend/server.ts',
		),
		url: E2E_READY_URL,
		reuseExistingServer: false,
		timeout: 30000,
	},
})

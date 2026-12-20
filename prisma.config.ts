import { defineConfig, env } from 'prisma/config'

import { resolveDbUrl } from './backend/db/url'

// Prisma ORM v7: connection URLs moved out of schema.prisma into prisma.config.ts.
// resolveDbUrl() anchors relative `file:./` URLs on the prisma dir so migrate
// writes to the same DB the runtime adapter (backend/db/client.ts) reads.
export default defineConfig({
	datasource: {
		url: resolveDbUrl(env('DATABASE_URL')),
	},
})

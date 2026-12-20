import { PrismaBunSqlite } from 'prisma-adapter-bun-sqlite'

import { PrismaClient } from '../../prisma/generated/client'
import { resolveDbUrl } from './url'

const prisma = new PrismaClient({
	adapter: new PrismaBunSqlite({
		url: resolveDbUrl(process.env.DATABASE_URL ?? 'file:./dev.db'),
	}),
})

export { prisma }

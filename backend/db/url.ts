import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * Prisma v7 moved connection URLs out of schema.prisma, and both the Prisma CLI
 * (prisma.config.ts) and the bun:sqlite driver adapter (backend/db/client.ts)
 * resolve a relative `file:./` URL against the CWD, which differs between
 * launchers. Anchor relative paths on the prisma dir (this file sits two levels
 * below it) so CLI and runtime always hit the same SQLite file. Absolute URLs
 * (e.g. prod `file:/data/prod.db`) pass through unchanged.
 */
export function resolveDbUrl(raw: string): string {
	if (!raw.startsWith('file:./')) return raw
	const prismaDir = resolve(
		dirname(fileURLToPath(import.meta.url)),
		'..',
		'..',
		'prisma',
	)
	return `file:${resolve(prismaDir, raw.slice('file:'.length))}`
}

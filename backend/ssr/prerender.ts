import Crypto from 'node:crypto'
import Fs from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { requestFromBrowser } from '@backend/ssr/request-from-browser'
import { isbot } from 'isbot'

export type PrerenderOptions = {
	/** Pathnames bots may receive a prerendered page for. */
	urls: string[]
	port: number
	cacheDir?: string
}

const CACHE_TTL_MINUTES = 5

// Minimal pathname-key sanitizer (inlined to avoid an extra dependency).
function sanitizePathname(pathname: string): string {
	const stripped = pathname.replace(/\//g, '_').replace(/[^a-zA-Z0-9._-]/g, '')
	return stripped || 'index'
}

/** Cache file for a render URL: the sanitized pathname, plus an md5 of the query when present. */
function cachePath(cacheDir: string, url: string): string {
	const { pathname, search } = new URL(url)
	const name = search
		? `${sanitizePathname(pathname)}_${Crypto.createHash('md5').update(search).digest('hex')}`
		: sanitizePathname(pathname)
	return join(cacheDir, `${name}.html`)
}

export function createPrerenderHandler(opts: PrerenderOptions): {
	handle: (req: Request) => Promise<Response | null>
} {
	const cacheDir =
		opts.cacheDir ?? Fs.mkdtempSync(join(tmpdir(), 'mino-prerender-'))
	Fs.mkdirSync(cacheDir, { recursive: true })

	const origin = `http://localhost:${opts.port}`

	// Returns a rendered Response, or null to let the request fall through.
	async function handle(req: Request): Promise<Response | null> {
		if (req.method !== 'GET') return null
		const userAgent = req.headers.get('user-agent') ?? ''

		// Lightpanda's own requests self-identify → break the recursion.
		if (userAgent.startsWith('Lightpanda/')) return null
		if (!isbot(userAgent)) return null

		const parsed = new URL(req.url)
		if (!opts.urls.includes(parsed.pathname)) return null

		const renderUrl = `${origin}${parsed.pathname}${parsed.search}`
		const filepath = cachePath(cacheDir, renderUrl)
		const cached = getCachedResponse(filepath)
		if (cached) return cached

		// Empty render (failure/timeout) → don't poison the cache; fall through to
		// the raw SPA shell so the bot still gets valid HTML instead of a blank page.
		const html = await requestFromBrowser(renderUrl).catch(() => '')
		if (!html) return null

		setCachedResponse(filepath, html)

		return new Response(html, {
			headers: { 'content-type': 'text/html; charset=utf-8' },
		})
	}

	return { handle }
}

function getCachedResponse(filepath: string): Response | null {
	if (!Fs.existsSync(filepath)) return null
	const fileAgeMinutes =
		(Date.now() - Fs.statSync(filepath).mtime.getTime()) / 60_000
	if (fileAgeMinutes <= CACHE_TTL_MINUTES) {
		return new Response(Fs.readFileSync(filepath), {
			headers: { 'content-type': 'text/html; charset=utf-8' },
		})
	}
	Fs.rmSync(filepath)
	return null
}

function setCachedResponse(filepath: string, html: string): void {
	try {
		Fs.writeFileSync(filepath, html)
	} catch {
		// cache write failure is non-fatal
	}
}

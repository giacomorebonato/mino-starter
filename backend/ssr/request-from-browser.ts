import { homedir } from 'node:os'
import { resolve as resolvePath } from 'node:path'

// Resolve the lightpanda binary the same way @lightpanda/browser does:
// LIGHTPANDA_EXECUTABLE_PATH wins, else ~/.cache/lightpanda-node/lightpanda.
// `.env.example` ships the key with an empty value and Bun auto-loads `.env`,
// so an empty string must count as unset.
export function lightpandaBinary(): string {
	return (
		process.env.LIGHTPANDA_EXECUTABLE_PATH ||
		resolvePath(`${homedir()}/.cache/lightpanda-node/lightpanda`)
	)
}

/**
 * Render `url` with the lightpanda CLI and return the dumped HTML.
 *
 * We spawn the CLI directly instead of using @lightpanda/browser's JS `fetch`
 * helper. The helper (1.3.2) only passes `--dump html` and does not expose
 * `--wait-until`, so the binary uses its default `load` event — which fires
 * before the SPA's async tRPC queries resolve, producing a render with
 * "Loading…" instead of the real content. `networkidle` waits for in-flight
 * XHR/fetch (the siteInfo query) to settle, so the dumped DOM contains the
 * rendered tagline. The CLI's own User-Agent ("Lightpanda/...") is what the
 * prerender handler matches to break the render-recursion loop.
 */
export async function requestFromBrowser(url: string): Promise<string> {
	const proc = Bun.spawn(
		[
			lightpandaBinary(),
			'fetch',
			url,
			'--dump',
			'html',
			'--wait-until',
			'networkidle',
		],
		{ stdout: 'pipe', stderr: 'ignore' },
	)
	const html = await new Response(proc.stdout).text()
	// Drain stdout before waiting, so a full pipe can never stall the child.
	const exitCode = await proc.exited
	if (exitCode !== 0) throw new Error(`lightpanda exited with code ${exitCode}`)
	return html
}

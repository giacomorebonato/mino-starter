import { rmSync } from 'node:fs'

export const AOT_OUTFILE = 'build/mino-server'

export function serverCompileArgs(): string[] {
	return [
		'compile',
		'backend/server.ts',
		'--outfile',
		AOT_OUTFILE,
		'--compile-exec-argv=--env-file=.env',
	]
}

export function aotEnabled(env: Record<string, string | undefined>): boolean {
	return env.SERVER_AOT !== '0'
}

export async function compileServer(
	args: string[] = serverCompileArgs(),
): Promise<number> {
	const result = Bun.spawnSync([process.execPath, ...args], {
		stdout: 'inherit',
		stderr: 'inherit',
	})
	if (result.exitCode !== 0) {
		throw new Error(`bun compile failed with exit code ${result.exitCode}`)
	}
	const stat = await Bun.file(AOT_OUTFILE).stat()
	return stat.size
}

export function removeCompiledServer(path: string = AOT_OUTFILE): void {
	rmSync(path, { force: true })
}

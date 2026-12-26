import { expect, test } from 'bun:test'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import {
	AOT_OUTFILE,
	aotEnabled,
	compileServer,
	removeCompiledServer,
	serverCompileArgs,
} from '../aot-server'

test('serverCompileArgs pins the bun compile invocation', () => {
	expect(AOT_OUTFILE).toBe('build/mino-server')
	expect(serverCompileArgs()).toEqual([
		'compile',
		'backend/server.ts',
		'--outfile',
		'build/mino-server',
		'--compile-exec-argv=--env-file=.env',
	])
})

test('aotEnabled is on unless SERVER_AOT=0', () => {
	expect(aotEnabled({})).toBe(true)
	expect(aotEnabled({ SERVER_AOT: '1' })).toBe(true)
	expect(aotEnabled({ SERVER_AOT: '0' })).toBe(false)
})

test('compileServer rejects when bun compile exits non-zero', async () => {
	await expect(compileServer(['compile', 'does-not-exist.ts'])).rejects.toThrow(
		'bun compile failed with exit code',
	)
})

test('removeCompiledServer deletes an existing file and tolerates a missing one', () => {
	const dir = mkdtempSync(join(tmpdir(), 'aot-server-'))
	const file = join(dir, 'mino-server')
	removeCompiledServer(file)
	writeFileSync(file, 'x')
	removeCompiledServer(file)
	expect(existsSync(file)).toBe(false)
})

import { afterEach, expect, test } from 'bun:test'
import { homedir } from 'node:os'
import { resolve } from 'node:path'

import { lightpandaBinary } from '@backend/ssr/request-from-browser'

const DEFAULT = resolve(`${homedir()}/.cache/lightpanda-node/lightpanda`)

afterEach(() => {
	delete process.env.LIGHTPANDA_EXECUTABLE_PATH
})

test('lightpandaBinary falls back to the cached binary when unset', () => {
	delete process.env.LIGHTPANDA_EXECUTABLE_PATH
	expect(lightpandaBinary()).toBe(DEFAULT)
})

// `.env.example` ships the key with an empty value, and Bun auto-loads `.env`,
// so the empty string reaches the process on every fresh bootstrap.
test('lightpandaBinary treats an empty value as unset', () => {
	process.env.LIGHTPANDA_EXECUTABLE_PATH = ''
	expect(lightpandaBinary()).toBe(DEFAULT)
})

test('lightpandaBinary honours an explicit path', () => {
	process.env.LIGHTPANDA_EXECUTABLE_PATH = '/opt/bin/lightpanda'
	expect(lightpandaBinary()).toBe('/opt/bin/lightpanda')
})

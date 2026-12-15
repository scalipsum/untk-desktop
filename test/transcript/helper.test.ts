import { afterAll, beforeAll, describe, expect, mock, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { electronStub, paths } from './electron-stub'

mock.module('electron', () => electronStub)

const FAKE_HELPER = `#!/usr/bin/env node
const out = (event) => process.stdout.write(JSON.stringify(event) + '\\n')
process.stdout.write('not json at all\\n')
out({ type: 'future-event', anything: true })
out({ type: 'ready', version: 1, pid: process.pid })
let session = null
const stop = (id, reason) => {
	out({ type: 'stopped', id, mode: session, reason: session ? reason : 'not-running' })
	session = null
}
require('readline')
	.createInterface({ input: process.stdin })
	.on('line', (line) => {
		const command = JSON.parse(line)
		const { id } = command
		switch (command.cmd) {
			case 'list-devices':
				out({ type: 'devices', id, extra: 1, devices: [] })
				break
			case 'permissions':
				out({ type: 'permissions', id, mic: 'granted', system: 'undetermined' })
				break
			case 'levels-only':
				session = 'levels'
				break
			case 'prepare':
				if (command.locale === 'slow') {
					let step = 0
					const tick = setInterval(() => {
						step++
						if (step < 6) out({ type: 'assets', locale: 'en-US', state: 'downloading', progress: step / 6 })
						else {
							clearInterval(tick)
							out({ type: 'prepared', id, locale: 'en-US' })
						}
					}, 60)
				}
				break
			case 'start':
				if (command.outputPath === 'hang') return
				if (session) return out({ type: 'error', id, code: 'busy', message: 'busy', fatal: false })
				if (command.outputPath === 'fatal')
					return out({ type: 'error', id, code: 'invalid_output_path', message: 'x', fatal: true })
				if (command.outputPath === 'warn')
					out({ type: 'error', id, code: 'device_not_found', message: 'x', fatal: false, source: 'mic' })
				session = 'record'
				out({ type: 'started', id, mode: 'record', startedAt: '2026-12-15T14:00:00.000Z', sources: { mic: null, system: true } })
				break
			case 'stop':
				stop(id, 'requested')
				break
			case 'crash':
				process.exit(1)
		}
	})
	.on('close', () => {
		if (session) stop(undefined, 'shutdown')
		process.exit(0)
	})
`

let root = ''

beforeAll(() => {
	root = mkdtempSync(join(tmpdir(), 'untk-helper-'))
	paths.root = root
	paths.root = root
	mkdirSync(join(root, 'Resources'))
	mkdirSync(join(root, 'MacOS'))
	const bin = join(root, 'MacOS', 'untk-transcriber')
	writeFileSync(bin, FAKE_HELPER)
	chmodSync(bin, 0o755)
	;(process as unknown as { resourcesPath: string }).resourcesPath = join(root, 'Resources')
})

afterAll(() => {
	rmSync(root, { recursive: true, force: true })
})

const load = async () => {
	const { TranscriberHelper, HelperError } = await import('../../src/main/transcript/helper')
	return { helper: new TranscriberHelper(), HelperError }
}

describe('TranscriberHelper protocol', () => {
	test('matches responses by id and ignores garbage and unknown events', async () => {
		const { helper } = await load()
		const seen: string[] = []
		helper.onEvent((event) => seen.push(event.type))
		const devices = await helper.request({ cmd: 'list-devices' }, 5000)
		expect(devices.type).toBe('devices')
		const permissions = await helper.request({ cmd: 'permissions' }, 5000)
		expect(permissions.system).toBe('undetermined')
		expect(seen).toContain('future-event')
		expect(seen).not.toContain('ready')
		await helper.shutdown()
	})

	test('a non-fatal sourced error does not fail the start', async () => {
		const { helper } = await load()
		const errors: string[] = []
		helper.onEvent((event) => event.type === 'error' && errors.push(event.code))
		const started = await helper.request(
			{ cmd: 'start', micDeviceId: null, outputPath: 'warn' },
			5000,
		)
		expect(started.mode).toBe('record')
		expect(errors).toEqual(['device_not_found'])
		await helper.request({ cmd: 'stop' }, 5000)
		await helper.shutdown()
	})

	test('a fatal error rejects with its code', async () => {
		const { helper, HelperError } = await load()
		const error = await helper
			.request({ cmd: 'start', micDeviceId: null, outputPath: 'fatal' }, 5000)
			.catch((reason) => reason)
		expect(error).toBeInstanceOf(HelperError)
		expect(error.code).toBe('invalid_output_path')
		await helper.shutdown()
	})

	test('a second start while a session runs is rejected as busy', async () => {
		const { helper } = await load()
		await helper.request({ cmd: 'start', micDeviceId: null, outputPath: '/x.jsonl' }, 5000)
		const error = await helper
			.request({ cmd: 'start', micDeviceId: null, outputPath: '/y.jsonl' }, 5000)
			.catch((reason) => reason)
		expect(error.code).toBe('busy')
		await helper.request({ cmd: 'stop' }, 5000)
		await helper.shutdown()
	})

	test('stopped cancels a pending levels-only', async () => {
		const { helper } = await load()
		const levels = helper
			.request({ cmd: 'levels-only', micDeviceId: null })
			.catch((reason) => reason)
		await Bun.sleep(100)
		await helper.request({ cmd: 'stop' }, 5000)
		expect((await levels).code).toBe('cancelled')
		await helper.shutdown()
	})

	test('times out a request that gets no response', async () => {
		const { helper } = await load()
		const error = await helper.request({ cmd: 'prepare' }, 150).catch((reason) => reason)
		expect(error.code).toBe('timeout')
		await helper.shutdown()
	})

	test('prepare keeps waiting while assets progress arrives', async () => {
		const { helper } = await load()
		const prepared = await helper.request({ cmd: 'prepare', locale: 'slow' }, 150)
		expect(prepared.type).toBe('prepared')
		await helper.shutdown()
	})

	test('prepare times out when assets progress stops', async () => {
		const { helper } = await load()
		const error = await helper.request({ cmd: 'prepare' }, 150).catch((reason) => reason)
		expect(error.code).toBe('timeout')
		expect(error.message).toContain('prepare')
		await helper.shutdown()
	})

	test('start and request-permissions have default timeouts', async () => {
		const { DEFAULT_TIMEOUTS, TranscriberHelper } = await import('../../src/main/transcript/helper')
		expect(DEFAULT_TIMEOUTS.start).toBeGreaterThan(0)
		expect(DEFAULT_TIMEOUTS.prepare).toBeGreaterThan(0)
		expect(DEFAULT_TIMEOUTS['request-permissions']).toBeGreaterThan(0)
		const helper = new TranscriberHelper({ start: 150, 'request-permissions': 150 })
		const start = await helper
			.request({ cmd: 'start', micDeviceId: null, outputPath: 'hang' })
			.catch((reason) => reason)
		expect(start.code).toBe('timeout')
		const permissions = await helper
			.request({ cmd: 'request-permissions', mic: true, system: true })
			.catch((reason) => reason)
		expect(permissions.code).toBe('timeout')
		await helper.shutdown()
	})

	test('a crash rejects pending requests, notifies once and respawns on next request', async () => {
		const { helper } = await load()
		let crashes = 0
		helper.onCrash(() => crashes++)
		const pending = helper.request({ cmd: 'crash' as never }, 5000).catch((reason) => reason)
		expect((await pending).code).toBe('helper_exited')
		expect(crashes).toBe(1)
		expect(helper.running).toBe(false)
		const devices = await helper.request({ cmd: 'list-devices' }, 5000)
		expect(devices.type).toBe('devices')
		await helper.shutdown()
		expect(crashes).toBe(1)
	})

	test('shutdown finalizes a running session without reporting a crash', async () => {
		const { helper } = await load()
		let crashes = 0
		const stops: string[] = []
		helper.onCrash(() => crashes++)
		helper.onEvent((event) => event.type === 'stopped' && stops.push(event.reason))
		await helper.request({ cmd: 'start', micDeviceId: null, outputPath: '/x.jsonl' }, 5000)
		await helper.shutdown()
		expect(stops).toEqual(['shutdown'])
		expect(crashes).toBe(0)
		expect(helper.running).toBe(false)
	})
})

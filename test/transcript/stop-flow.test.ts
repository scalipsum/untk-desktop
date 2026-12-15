import { afterAll, beforeEach, describe, expect, mock, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { auth, docsAuthStub } from './docs-auth-stub'
import { appHandlers, electronStub, paths } from './electron-stub'
import type { Notice } from '../../src/main/notifier'

const userData = mkdtempSync(join(tmpdir(), 'untk-flow-'))
paths.userData = userData

type FakeHelper = {
	requests: { cmd: string; [key: string]: unknown }[]
	events: ((event: any) => void)[]
	crashes: (() => void)[]
	shutdowns: number
	failStop?: boolean
	failStart?: Error
	afterStart?: () => void
}
const helperState: FakeHelper = { requests: [], events: [], crashes: [], shutdowns: 0 }

mock.module('electron', () => electronStub)

mock.module('../../src/main/transcript/helper', () => ({
	HelperError: class HelperError extends Error {
		constructor(
			readonly code: string,
			message: string,
		) {
			super(message)
		}
	},
	TranscriberHelper: class {
		get running() {
			return true
		}
		onEvent(listener: (event: any) => void) {
			helperState.events.push(listener)
		}
		onCrash(listener: () => void) {
			helperState.crashes.push(listener)
		}
		async request(command: { cmd: string }) {
			helperState.requests.push(command)
			if (command.cmd === 'start') {
				if (helperState.failStart) throw helperState.failStart
				helperState.afterStart?.()
				return { type: 'started', mode: 'record', startedAt: new Date().toISOString() }
			}
			if (command.cmd === 'stop' && helperState.failStop) throw new Error('helper_exited')
			if (command.cmd === 'stop') return { type: 'stopped', reason: 'requested' }
			return { type: command.cmd }
		}
		async shutdown() {
			helperState.shutdowns++
		}
	},
}))

let popupHandlers: any
mock.module('../../src/main/transcript/popup', () => ({
	openPopup: (handlers: unknown, options: { onClosed: (byBlur: boolean) => void }) => {
		popupHandlers = handlers
		return {
			window: { close: () => options.onClosed(false) },
			hold: (task: Promise<unknown>) => task,
			holdUntilFocus: () => undefined,
			level: () => undefined,
			model: () => undefined,
			issue: () => undefined,
		}
	},
}))

const trayStates: string[] = []
const tray = { fail: false }
mock.module('../../src/main/transcript/tray', () => ({
	createCallTray: () => (next: { state: string }) => {
		if (tray.fail) throw new Error('ENOENT: tray icon missing')
		trayStates.push(next.state)
	},
}))

mock.module('../../src/main/transcript/docs-auth', () => docsAuthStub)

const created: { parentId: string | null; title: string; markdown: string }[] = []
const docs = { failCreate: undefined as Error | undefined }
const realClient = { ...(await import('../../src/main/transcript/docs-client')) }
mock.module('../../src/main/transcript/docs-client', () => ({
	...realClient,
	ensureMeetingsFolder: async () => ({ id: 'meetings-id' }),
	listTree: async () => [],
	createFolder: async () => ({ id: 'f', kind: 'folder', title: 'f' }),
	createDocument: async (parentId: string | null, title: string, markdown: string) => {
		if (docs.failCreate) throw docs.failCreate
		created.push({ parentId, title, markdown })
		return { id: 'doc-1', url: 'https://docs.example.test/doc-1' }
	},
}))

const realSummary = { ...(await import('../../src/main/transcript/summary')) }
mock.module('../../src/main/transcript/summary', () => ({
	...realSummary,
	summarize: async () => ['They agreed to ship on Thursday.'],
}))

afterAll(() => {
	mock.module('../../src/main/transcript/docs-client', () => realClient)
	mock.module('../../src/main/transcript/summary', () => realSummary)
	rmSync(userData, { recursive: true, force: true })
})

const { createTranscript } = await import('../../src/main/transcript')
const { setNotifier } = await import('../../src/main/notifier')
const { segmentsPath, pendingRecords, loadSettings, rememberNames } =
	await import('../../src/main/transcript/records')

const notices: Notice[] = []
setNotifier({ show: (notice) => notices.push(notice), dismiss: () => undefined })

const transcript = createTranscript({
	getShell: () => undefined,
	ensureShell: () => {
		throw new Error('no shell in tests')
	},
})

const target = { parentId: null, parentTitle: 'Meetings', meetings: true }
const lastNotice = () => notices.at(-1)!
const emit = (event: unknown) => helperState.events.forEach((listener) => listener(event))

async function startRecording() {
	transcript.toggle()
	await popupHandlers.record({ between: ['Dana'], micDeviceId: null, target })
	expect(transcript.status().phase.state).toBe('recording')
	const record = (await pendingRecords()).at(-1)!
	writeFileSync(
		segmentsPath(record.id),
		`${JSON.stringify({ source: 'system', start: 1, end: 3, text: 'Hello there.' })}\n`,
	)
	return record
}

beforeEach(() => {
	notices.length = 0
	trayStates.length = 0
	created.length = 0
	helperState.requests.length = 0
	helperState.failStop = false
	helperState.failStart = undefined
	helperState.afterStart = undefined
	auth.signedIn = true
	docs.failCreate = undefined
	tray.fail = false
})

describe('stop flow', () => {
	test('stop, summarize, create the document in Meetings and clear the files', async () => {
		const record = await startRecording()
		transcript.toggle()
		await Bun.sleep(100)
		expect(helperState.requests.map((r) => r.cmd)).toContain('stop')
		expect(created).toHaveLength(1)
		expect(created[0]!.parentId).toBe('meetings-id')
		expect(created[0]!.markdown).toContain('They agreed to ship on Thursday.')
		expect(lastNotice().title).toBe('Call saved to Meetings')
		expect(existsSync(segmentsPath(record.id))).toBe(false)
		expect(transcript.status().phase.state === 'saved').toBe(true)
		expect(trayStates).toEqual(['recording', 'stopping', 'summarizing', 'saving', 'saved'])
	})

	test('a Docs failure keeps the JSONL and offers Retry, which then saves', async () => {
		const record = await startRecording()
		docs.failCreate = new Error('boom')
		transcript.toggle()
		await Bun.sleep(100)
		expect(lastNotice().title).toBe('Could not save the call to Docs')
		expect(lastNotice().actionLabel).toBe('Retry')
		expect(existsSync(segmentsPath(record.id))).toBe(true)
		expect((await pendingRecords()).map((r) => r.id)).toContain(record.id)
		expect(transcript.status().phase.state).toBe('idle')
		docs.failCreate = undefined
		lastNotice().onAction!()
		await Bun.sleep(100)
		expect(created).toHaveLength(1)
		expect(existsSync(segmentsPath(record.id))).toBe(false)
	})

	test('being signed out keeps the JSONL and offers Reconnect', async () => {
		const record = await startRecording()
		auth.signedIn = false
		transcript.toggle()
		await Bun.sleep(100)
		expect(lastNotice().title).toBe('Docs access ended')
		expect(lastNotice().actionLabel).toBe('Reconnect')
		expect(existsSync(segmentsPath(record.id))).toBe(true)
		lastNotice().onAction!()
		await Bun.sleep(100)
		expect(created).toHaveLength(1)
		expect(existsSync(segmentsPath(record.id))).toBe(false)
	})

	test('a failing stop request still saves what was written', async () => {
		const record = await startRecording()
		helperState.failStop = true
		transcript.toggle()
		await Bun.sleep(100)
		expect(helperState.requests.map((r) => r.cmd)).toContain('stop')
		expect(created).toHaveLength(1)
		expect(existsSync(segmentsPath(record.id))).toBe(false)
	})

	test('a helper crash during recording keeps the JSONL and offers to save it', async () => {
		const record = await startRecording()
		helperState.crashes.forEach((listener) => listener())
		await Bun.sleep(50)
		expect(transcript.status().phase.state).toBe('idle')
		expect(lastNotice().title).toBe('Recording stopped')
		expect(lastNotice().actionLabel).toBe('Save transcript')
		expect(existsSync(segmentsPath(record.id))).toBe(true)
		lastNotice().onAction!()
		await Bun.sleep(100)
		expect(created).toHaveLength(1)
	})

	test('a fatal helper stop during recording ends the session without losing it', async () => {
		const record = await startRecording()
		emit({ type: 'stopped', mode: 'record', reason: 'error' })
		await Bun.sleep(50)
		expect(transcript.status().phase.state).toBe('idle')
		expect(existsSync(segmentsPath(record.id))).toBe(true)
		await pendingRecords()
	})

	test('a stop that lands while the session is still starting ends it through the save path', async () => {
		helperState.afterStart = () => emit({ type: 'stopped', mode: 'record', reason: 'error' })
		transcript.toggle()
		await popupHandlers.record({ between: ['Dana'], micDeviceId: null, target })
		await Bun.sleep(50)
		expect(transcript.status().phase.state).toBe('idle')
		expect(lastNotice().title).toBe('Recording stopped')
		expect(lastNotice().actionLabel).toBe('Save transcript')
		const record = (await pendingRecords()).sort((a, b) => a.id.localeCompare(b.id)).at(-1)!
		expect(record.durationSec).toBeGreaterThanOrEqual(0)
		writeFileSync(
			segmentsPath(record.id),
			`${JSON.stringify({ source: 'system', start: 1, end: 3, text: 'Hello there.' })}\n`,
		)
		lastNotice().onAction!()
		await Bun.sleep(100)
		expect(created).toHaveLength(1)
		expect(existsSync(segmentsPath(record.id))).toBe(false)
	})

	test('a start timeout surfaces its code, stops the helper and leaves the session idle', async () => {
		const { HelperError } = await import('../../src/main/transcript/helper')
		helperState.failStart = new HelperError('timeout', 'timeout: start got no response for 30s')
		transcript.toggle()
		const error = await popupHandlers
			.record({ between: [], micDeviceId: null, target })
			.catch((reason: Error) => reason)
		expect(String(error)).toContain('timeout')
		expect(helperState.requests.map((r) => r.cmd)).toContain('stop')
		expect(transcript.status().phase.state).not.toBe('recording')
		transcript.toggle()
	})

	test('a tray failure after the helper started keeps recording and closes the popup', async () => {
		tray.fail = true
		transcript.toggle()
		await popupHandlers.record({ between: ['Dana'], micDeviceId: null, target })
		expect(transcript.status().phase.state).toBe('recording')
		expect(transcript.status().setupOpen).toBe(false)
		tray.fail = false
		transcript.toggle()
		await Bun.sleep(100)
		expect(helperState.requests.map((r) => r.cmd)).toContain('stop')
	})

	test('a second record while one runs is refused', async () => {
		await startRecording()
		const error = await popupHandlers
			.record({ between: [], micDeviceId: null, target })
			.catch((reason: Error) => reason)
		expect(String(error)).toContain('busy')
		transcript.toggle()
		await Bun.sleep(100)
	})
})

describe('recent names', () => {
	test('remembers names newest first, deduplicated case-insensitively and capped', async () => {
		await rememberNames(['Dana', 'Lee'])
		await rememberNames(['lee', 'Priya'])
		expect((await loadSettings()).names).toEqual(['lee', 'Priya', 'Dana'])
		await rememberNames(Array.from({ length: 40 }, (_, i) => `Person ${i}`))
		expect((await loadSettings()).names).toHaveLength(30)
	})

	test('concurrent name and target writes do not lose each other', async () => {
		const { saveTarget } = await import('../../src/main/transcript/records')
		await Promise.all([
			...Array.from({ length: 10 }, (_, i) => rememberNames([`Racer ${i}`])),
			saveTarget({ parentId: 'p1', parentTitle: 'Racing', meetings: false }),
			rememberNames(['Late Racer']),
		])
		const settings = await loadSettings()
		expect(settings.target?.parentTitle).toBe('Racing')
		for (let i = 0; i < 10; i++) expect(settings.names).toContain(`Racer ${i}`)
		expect(settings.names).toContain('Late Racer')
	})

	test('recording stores the names the user typed, including people outside the org', async () => {
		transcript.toggle()
		await popupHandlers.record({ between: ['Zed Outsider'], micDeviceId: null, target })
		expect((await loadSettings()).names[0]).toBe('Zed Outsider')
		transcript.toggle()
		await Bun.sleep(100)
	})
})

describe('quit', () => {
	test('quitting mid-recording writes the duration and shuts the helper down', async () => {
		const record = await startRecording()
		let prevented = false
		appHandlers.get('before-quit')!({ preventDefault: () => (prevented = true) })
		await Bun.sleep(100)
		expect(prevented).toBe(true)
		expect(helperState.shutdowns).toBe(1)
		const saved = (await pendingRecords()).find((r) => r.id === record.id)!
		expect(saved.durationSec).toBeGreaterThanOrEqual(0)
		expect(existsSync(segmentsPath(record.id))).toBe(true)
	})
})

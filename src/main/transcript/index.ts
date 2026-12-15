import { app, shell as electronShell, powerMonitor } from 'electron'
import { log } from '../log'
import { execFileSync } from 'node:child_process'
import { userInfo } from 'node:os'
import type {
	AudioSource,
	FolderNode,
	SaveTarget,
	TranscriptPhase,
	TranscriptStatus,
} from '../../shared/transcript'
import { appById } from '../apps'
import { notifier, type Notice } from '../notifier'
import type { Shell } from '../shell'
import { buildTranscriptMarkdown, defaultTitle } from './document'
import { DocsAuthError, isSignedIn, signIn } from './docs-auth'
import {
	createDocument,
	createFolder,
	ensureMeetingsFolder,
	listTree,
	type DocsNodeKind,
} from './docs-client'
import { HelperError, TranscriberHelper } from './helper'
import { openPopup, type Popup, type PopupHandlers } from './popup'
import {
	loadSettings,
	newRecordId,
	pendingRecords,
	readSegments,
	rememberNames,
	removeRecord,
	saveTarget,
	segmentsPath,
	writeRecord,
	type TranscriptRecord,
} from './records'
import { summarize } from './summary'
import { createCallTray, type TrayState } from './tray'

export type Transcript = {
	status: () => TranscriptStatus
	onChange: (listener: (status: TranscriptStatus) => void) => () => void
	toggle: () => void
	retryPending: () => Promise<void>
}

const SETTINGS_URL: Record<AudioSource, string> = {
	mic: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
	system: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture',
}
const NOTICE_KEY = 'call-transcript'
const STOP_TIMEOUT_MS = 30_000
const QUERY_TIMEOUT_MS = 10_000
const CRASH_RESTART_DELAY_MS = 1_000
const SAVED_STRIP_MS = 2_000
const SAVED_TOAST_MS = 15_000
const BLUR_REOPEN_GUARD_MS = 400
const SIGNAL_RMS = 0.003
const SILENCE_MS = 10 * 60 * 1000
const SILENCE_CHECK_MS = 30_000
const LOST_SOURCE_CODES = new Set(['device_not_found', 'system_tap_failed', 'capture_failed'])

const noop = () => undefined

const guard = (label: string, task: () => void) => {
	try {
		task()
	} catch (error) {
		log.error(`[transcript] ${label} failed`, error)
	}
}

const toFolderNode = (node: {
	id: string
	kind: DocsNodeKind
	title: string
	parentId?: string | null
}): FolderNode => ({
	id: node.id,
	kind: node.kind === 'folder' ? 'folder' : 'document',
	title: node.title,
	parentId: node.parentId ?? null,
})

const destination = (target: SaveTarget) => target.newDocumentTitle || target.parentTitle

function memberName() {
	try {
		const name = execFileSync('id', ['-F'], { encoding: 'utf8', timeout: 2000 }).trim()
		if (name) return name
	} catch {
		return userInfo().username
	}
	return userInfo().username
}

export function createTranscript(options: {
	getShell: () => Shell | undefined
	ensureShell: () => Shell
}): Transcript {
	const helper = new TranscriberHelper()
	const listeners = new Set<(status: TranscriptStatus) => void>()
	let phase: TranscriptPhase = { state: 'idle' }
	let popup: Popup | undefined
	let recording: TranscriptRecord | undefined
	let monitoring = false
	let starting = false
	let stoppedWhileStarting = false
	let monitoredMic: string | null = null
	let quitting = false
	let lastBlurClose = 0
	let lastSignal = 0
	let silencePrompted = false
	let silenceTimer: ReturnType<typeof setInterval> | undefined
	let savedTimer: ReturnType<typeof setTimeout> | undefined
	let queue: Promise<unknown> = Promise.resolve()

	const status = (): TranscriptStatus => ({ phase, setupOpen: !!popup })
	const emit = () => {
		for (const listener of listeners) guard('status listener', () => listener(status()))
	}
	const setPhase = (next: TranscriptPhase) => {
		clearTimeout(savedTimer)
		phase = next
		emit()
	}

	const showShell = () => {
		const shell = options.ensureShell()
		if (shell.window.isMinimized()) shell.window.restore()
		shell.window.show()
		shell.window.focus()
		return shell
	}

	const notify = (notice: Omit<Notice, 'key'>) => notifier.show({ key: NOTICE_KEY, ...notice })

	const serial = <T>(task: () => Promise<T>): Promise<T> => {
		const run = queue.then(task, task)
		queue = run.catch(noop)
		return run
	}

	const stopSession = async () => {
		await helper.request({ cmd: 'stop' }, STOP_TIMEOUT_MS).catch((error) => {
			log.warn('[transcript] stop failed', error)
		})
	}

	const monitor = (micDeviceId: string | null) =>
		serial(async () => {
			if (monitoring) {
				monitoring = false
				await stopSession()
			}
			if (!popup || phase.state === 'recording') return
			await helper.request({ cmd: 'levels-only', micDeviceId })
			monitoring = true
			monitoredMic = micDeviceId
		})

	const stopMonitor = () =>
		serial(async () => {
			if (!monitoring) return
			monitoring = false
			await stopSession()
		})

	const openInDocs = (url: string | undefined) => () => {
		notifier.dismiss(NOTICE_KEY)
		showShell().show('docs', url ?? appById('docs').origin)
	}

	let finish: (requested: boolean) => Promise<void> = async () => undefined

	const callTray = createCallTray(
		() => void finish(true),
		() => void showShell(),
	)
	const setTray = (next: TrayState) => guard('tray', () => callTray(next))

	const fail = (record: TranscriptRecord, error: unknown, withPhases: boolean) => {
		log.error('[transcript] save failed', error)
		if (withPhases) setPhase({ state: 'idle' })
		setTray({ state: 'none' })
		if (error instanceof DocsAuthError)
			notify({
				tone: 'error',
				title: 'Docs access ended',
				actionLabel: 'Reconnect',
				onAction: () =>
					void signIn()
						.then(() => retry(record))
						.catch((reason) => fail(record, reason, false)),
			})
		else
			notify({
				tone: 'error',
				title: 'Could not save the call to Docs',
				actionLabel: 'Retry',
				onAction: () => void retry(record),
			})
	}

	const save = async (record: TranscriptRecord, withPhases: boolean) => {
		const stage = (state: 'summarizing' | 'saving') => {
			if (!withPhases) return
			setPhase({ state })
			setTray({ state })
		}
		try {
			if (!(await isSignedIn()))
				throw new DocsAuthError('Not signed in to UNTK Docs', 'not_signed_in')
			const segments = await readSegments(record.id)
			if (!segments.length) {
				await removeRecord(record.id)
				if (withPhases) setPhase({ state: 'idle' })
				setTray({ state: 'none' })
				notify({ tone: 'info', title: 'Nothing was transcribed', timeoutMs: SAVED_TOAST_MS })
				return
			}
			notify({ tone: 'progress', title: 'Saving your call to Docs…' })
			stage('summarizing')
			const summary = await summarize({ between: record.between, segments })
			stage('saving')
			const startedAt = new Date(record.startedAt)
			const typed = record.target.newDocumentTitle?.trim()
			const title = typed && typed !== 'Untitled' ? typed : defaultTitle(startedAt, record.between)
			const markdown = buildTranscriptMarkdown({
				title,
				between: record.between,
				startedAt,
				durationSec: record.durationSec ?? 0,
				summary,
				segments,
			})
			const parentId = record.target.meetings
				? (await ensureMeetingsFolder()).id
				: record.target.parentId
			const created = await createDocument(parentId, title, markdown)
			await removeRecord(record.id)
			const open = openInDocs(created.url)
			notify({
				tone: summary.length ? 'success' : 'warning',
				title: summary.length
					? `Call saved to ${destination(record.target)}`
					: 'Saved without a summary',
				actionLabel: 'Open in Docs',
				onAction: open,
				timeoutMs: SAVED_TOAST_MS,
			})
			setTray({ state: 'saved', openInDocs: open })
			if (withPhases) {
				setPhase({ state: 'saved' })
				savedTimer = setTimeout(() => setPhase({ state: 'idle' }), SAVED_STRIP_MS)
			}
		} catch (error) {
			fail(record, error, withPhases)
		}
	}

	const retry = async (record: TranscriptRecord) => {
		await save(record, phase.state === 'idle' || phase.state === 'saved')
	}

	const stopSilenceGuard = () => clearInterval(silenceTimer)

	const startSilenceGuard = () => {
		lastSignal = Date.now()
		silencePrompted = false
		silenceTimer = setInterval(() => {
			if (phase.state !== 'recording' || silencePrompted) return
			if (Date.now() - lastSignal < SILENCE_MS) return
			silencePrompted = true
			notify({
				tone: 'info',
				title: 'No audio for 10 minutes',
				actionLabel: 'Stop',
				onAction: () => void finish(true),
			})
		}, SILENCE_CHECK_MS)
	}

	finish = async (requested: boolean) => {
		const record = recording
		if (!record || phase.state !== 'recording') return
		recording = undefined
		stopSilenceGuard()
		if (requested) {
			setPhase({ state: 'stopping' })
			setTray({ state: 'stopping' })
			await serial(stopSession)
		}
		record.durationSec = Math.round((Date.now() - Date.parse(record.startedAt)) / 1000)
		await writeRecord(record).catch(noop)
		if (requested) {
			await save(record, true)
			return
		}
		setPhase({ state: 'idle' })
		setTray({ state: 'none' })
		notify({
			tone: 'error',
			title: 'Recording stopped',
			actionLabel: 'Save transcript',
			onAction: () => void retry(record),
		})
	}

	helper.onEvent((event) => {
		switch (event.type) {
			case 'level':
				if (event.rms >= SIGNAL_RMS && phase.state === 'recording') {
					lastSignal = Date.now()
					silencePrompted = false
				}
				popup?.level(event.source, event.rms)
				break
			case 'assets':
				popup?.model(
					event.state === 'installed'
						? { state: 'installed' }
						: { state: 'downloading', progress: event.progress, locale: event.locale },
				)
				break
			case 'error':
				log.warn('[transcriber] error', {
					code: event.code,
					source: event.source ?? null,
					fatal: !!event.fatal,
				})
				if (event.source) popup?.issue({ source: event.source, code: event.code })
				if (
					phase.state === 'recording' &&
					event.source &&
					!event.fatal &&
					LOST_SOURCE_CODES.has(event.code)
				)
					notify({
						tone: 'warning',
						title:
							event.source === 'mic'
								? 'Lost the microphone. Still recording the call.'
								: 'Lost system audio. Still recording your mic.',
					})
				break
			case 'stopped':
				if (event.mode === 'levels') monitoring = false
				if (event.mode === 'record' && event.reason !== 'requested' && !quitting) {
					if (starting) stoppedWhileStarting = true
					else void finish(false)
				}
				break
		}
	})

	helper.onCrash(() => {
		monitoring = false
		if (quitting) return
		if (phase.state === 'recording') void finish(false)
		else if (popup)
			setTimeout(() => {
				if (popup && !monitoring)
					monitor(monitoredMic).catch((error) => log.warn('[transcript] restart', error))
			}, CRASH_RESTART_DELAY_MS)
	})

	powerMonitor.on('suspend', () => void finish(true))

	const requireSignedIn = async () => {
		if (!(await isSignedIn())) throw new Error('not_signed_in: Not signed in to UNTK Docs')
	}

	const handlers: PopupHandlers = {
		init: async () => {
			const settings = await loadSettings()
			return {
				signedIn: await isSignedIn().catch(() => false),
				me: memberName(),
				target: settings.target,
				recentNames: settings.names,
			}
		},
		permissions: async () => {
			const result = await helper.request({ cmd: 'permissions' }, QUERY_TIMEOUT_MS)
			return { mic: result.mic, system: result.system }
		},
		requestPermissions: async (sources) => {
			const request = helper.request({ cmd: 'request-permissions', ...sources })
			const result = await (popup ? popup.hold(request) : request)
			return { mic: result.mic, system: result.system }
		},
		openSettings: async (source) => {
			popup?.holdUntilFocus()
			await electronShell.openExternal(SETTINGS_URL[source])
		},
		signIn: async () => {
			try {
				await (popup ? popup.hold(signIn()) : signIn())
				return 'ok'
			} catch (error) {
				if (
					error instanceof DocsAuthError &&
					(error.code === 'cancelled' || error.code === 'denied')
				)
					return error.code
				log.warn('[transcript] sign-in failed', error)
				return 'failed'
			}
		},
		listFolder: async (parentId) => {
			await requireSignedIn()
			const nodes = await listTree(parentId ?? undefined, 1)
			return nodes
				.filter((node) => node.kind !== 'file' && (node.parentId ?? null) === parentId)
				.map(toFolderNode)
		},
		createFolder: async (parent, title) => {
			await requireSignedIn()
			const parentId = parent.meetings ? (await ensureMeetingsFolder()).id : parent.parentId
			return { ...toFolderNode(await createFolder(parentId, title)), parentId }
		},
		devices: async () => {
			const { devices } = await helper.request({ cmd: 'list-devices' }, QUERY_TIMEOUT_MS)
			return devices.map(({ id, name, transport, isDefault }) => ({
				id,
				name,
				transport,
				isDefault,
			}))
		},
		monitor,
		prepare: async () => {
			try {
				await helper.request({ cmd: 'prepare' })
				popup?.model({ state: 'installed' })
			} catch (error) {
				popup?.model({
					state: 'failed',
					code: error instanceof HelperError ? error.code : 'unknown',
				})
			}
		},
		record: ({ between, micDeviceId, target }) =>
			serial(async () => {
				if (phase.state !== 'idle' && phase.state !== 'saved')
					throw new Error('busy: A call is already being transcribed')
				if (monitoring) {
					monitoring = false
					await stopSession()
				}
				const id = newRecordId()
				starting = true
				stoppedWhileStarting = false
				try {
					const started = await helper
						.request({
							cmd: 'start',
							micDeviceId,
							outputPath: segmentsPath(id),
						})
						.catch(async (error) => {
							if (error instanceof HelperError && error.code === 'timeout') await stopSession()
							throw error
						})
					const record: TranscriptRecord = { id, between, target, startedAt: started.startedAt }
					await rememberNames(between).catch(noop)
					await writeRecord(record).catch(async (error) => {
						await stopSession()
						throw error
					})
					recording = record
					const startedAt = Date.parse(started.startedAt)
					setPhase({ state: 'recording', startedAt })
					setTray({ state: 'recording', startedAt, destination: destination(target) })
					startSilenceGuard()
					guard('popup close', () => popup?.window.close())
					if (stoppedWhileStarting) await finish(false)
				} finally {
					starting = false
				}
			}),
		rememberTarget: (target) => saveTarget(target),
	}

	const open = () => {
		if (Date.now() - lastBlurClose < BLUR_REOPEN_GUARD_MS) return
		popup = openPopup(handlers, {
			parent: options.getShell()?.window,
			onClosed: (byBlur) => {
				popup = undefined
				if (byBlur) lastBlurClose = Date.now()
				emit()
				void stopMonitor()
			},
		})
		emit()
	}

	app.on('before-quit', (event) => {
		if (quitting || !helper.running) return
		event.preventDefault()
		quitting = true
		const record = recording
		recording = undefined
		stopSilenceGuard()
		void (async () => {
			if (record) {
				record.durationSec = Math.round((Date.now() - Date.parse(record.startedAt)) / 1000)
				await writeRecord(record).catch(noop)
			}
			await helper.shutdown()
		})().finally(() => app.quit())
	})

	return {
		status,
		onChange: (listener) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		toggle: () => {
			if (popup) popup.window.close()
			else if (phase.state === 'recording') void finish(true)
			else if (phase.state === 'idle' || phase.state === 'saved') open()
		},
		retryPending: async () => {
			const records = await pendingRecords()
			if (!records.length) return
			notify({
				tone: 'error',
				title: 'Could not save the call to Docs',
				actionLabel: 'Retry',
				onAction: () =>
					void (async () => {
						for (const record of records) await retry(record)
					})(),
			})
		},
	}
}

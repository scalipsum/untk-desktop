import { app, shell as electronShell } from 'electron'
import type { AudioSource, FolderNode, TranscriptPhase } from '../../shared/transcript'
import { appById } from '../apps'
import { notifier } from '../notifier'
import type { Shell } from '../shell'
import { buildTranscriptMarkdown, defaultTitle } from './document'
import { isSignedIn, signIn } from './docs-auth'
import {
	createDocument,
	createFolder,
	ensureMeetingsFolder,
	listTree,
	type DocsNodeKind,
} from './docs-client'
import { TranscriberHelper } from './helper'
import { openPopup, type Popup, type PopupHandlers } from './popup'
import {
	newRecordId,
	pendingRecords,
	readSegments,
	removeRecord,
	segmentsPath,
	writeRecord,
	type TranscriptRecord,
} from './records'
import { summarize } from './summary'
import { showRecordingTray, type RecordingTray } from './tray'

export type Transcript = {
	phase: () => TranscriptPhase
	onPhase: (listener: (phase: TranscriptPhase) => void) => () => void
	toggle: () => void
	retryPending: () => Promise<void>
}

const SETTINGS_URL: Record<AudioSource, string> = {
	mic: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
	system: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AudioCapture',
}
const STOP_TIMEOUT_MS = 30_000
const QUERY_TIMEOUT_MS = 10_000
const CRASH_RESTART_DELAY_MS = 1_000

const noop = () => undefined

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

export function createTranscript(options: {
	getShell: () => Shell | undefined
	ensureShell: () => Shell
}): Transcript {
	const helper = new TranscriberHelper()
	const phaseListeners = new Set<(phase: TranscriptPhase) => void>()
	let phase: TranscriptPhase = { state: 'idle' }
	let popup: Popup | undefined
	let tray: RecordingTray | undefined
	let recording: TranscriptRecord | undefined
	let monitoring = false
	let monitoredMic: string | null = null
	let quitting = false
	let queue: Promise<unknown> = Promise.resolve()

	const setPhase = (next: TranscriptPhase) => {
		phase = next
		for (const listener of phaseListeners) listener(next)
	}

	const serial = <T>(task: () => Promise<T>): Promise<T> => {
		const run = queue.then(task, task)
		queue = run.catch(noop)
		return run
	}

	const stopSession = async () => {
		await helper.request({ cmd: 'stop' }, STOP_TIMEOUT_MS).catch((error) => {
			console.warn('[transcript] stop failed', error)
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

	const showShell = () => {
		const shell = options.ensureShell()
		if (shell.window.isMinimized()) shell.window.restore()
		shell.window.show()
		shell.window.focus()
		return shell
	}

	const noticeKey = (record: TranscriptRecord) => `transcript:${record.id}`

	const save = async (record: TranscriptRecord) => {
		const key = noticeKey(record)
		notifier.dismiss(key)
		try {
			const segments = await readSegments(record.id)
			if (!segments.length) {
				await removeRecord(record.id)
				notifier.show({
					key,
					title: 'No speech was transcribed',
					actionLabel: 'OK',
					onAction: noop,
				})
				return
			}
			const startedAt = new Date(record.startedAt)
			const summary = await summarize({ between: record.between, segments }).catch((error) => {
				console.warn('[transcript] summary failed', error)
				return [] as string[]
			})
			const title = record.target.newDocumentTitle || defaultTitle(startedAt, record.between)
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
			notifier.show({
				key,
				title: `Transcript saved to ${record.target.parentTitle}`,
				actionLabel: 'Open in Docs',
				onAction: () => showShell().show('docs', created.url ?? appById('docs').origin),
			})
		} catch (error) {
			console.error('[transcript] save failed', error)
			notifier.show({
				key,
				title: 'Could not save the call transcript',
				actionLabel: 'Retry',
				onAction: () => void retry(record),
			})
		}
	}

	const retry = async (record: TranscriptRecord) => {
		const showSaving = phase.state === 'idle'
		if (showSaving) setPhase({ state: 'saving' })
		await save(record)
		if (showSaving && phase.state === 'saving') setPhase({ state: 'idle' })
	}

	const finish = async (requestStop: boolean) => {
		const record = recording
		if (!record || phase.state !== 'recording') return
		recording = undefined
		setPhase({ state: 'saving' })
		tray?.saving()
		if (requestStop) await serial(stopSession)
		record.durationSec = Math.round((Date.now() - Date.parse(record.startedAt)) / 1000)
		await writeRecord(record).catch(noop)
		await save(record)
		tray?.destroy()
		tray = undefined
		setPhase({ state: 'idle' })
	}

	helper.onEvent((event) => {
		switch (event.type) {
			case 'level':
				popup?.level(event.source, event.rms)
				break
			case 'assets':
				popup?.model(
					event.state === 'installed'
						? { state: 'installed' }
						: { state: 'downloading', progress: event.progress },
				)
				break
			case 'error':
				if (event.source) popup?.issue({ source: event.source, code: event.code })
				break
			case 'stopped':
				if (event.mode === 'levels') monitoring = false
				if (event.mode === 'record' && event.reason !== 'requested' && !quitting) void finish(false)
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
					monitor(monitoredMic).catch((error) => console.warn('[transcript] restart', error))
			}, CRASH_RESTART_DELAY_MS)
	})

	const handlers: PopupHandlers = {
		init: async () => {
			const permissions = await helper.request({ cmd: 'permissions' }, QUERY_TIMEOUT_MS)
			const signedIn = await isSignedIn().catch(() => false)
			return { permissions: { mic: permissions.mic, system: permissions.system }, signedIn }
		},
		requestPermissions: async (sources) => {
			const result = await helper.request({ cmd: 'request-permissions', ...sources })
			return { mic: result.mic, system: result.system }
		},
		openSettings: (source) => electronShell.openExternal(SETTINGS_URL[source]),
		signIn: async () => {
			await signIn()
			return isSignedIn()
		},
		listFolder: async (parentId) => {
			const nodes = await listTree(parentId ?? undefined, 1)
			return nodes
				.filter((node) => node.kind !== 'file' && (node.parentId ?? null) === parentId)
				.map(toFolderNode)
		},
		createFolder: async (parentId, title) => ({
			...toFolderNode(await createFolder(parentId, title)),
			parentId,
		}),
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
				const code = (error as { code?: string }).code ?? 'unknown'
				popup?.model({ state: 'failed', code })
			}
		},
		record: ({ between, micDeviceId, target }) =>
			serial(async () => {
				if (phase.state !== 'idle') throw new Error('A call is already being transcribed')
				if (monitoring) {
					monitoring = false
					await stopSession()
				}
				const id = newRecordId()
				const started = await helper.request({
					cmd: 'start',
					micDeviceId,
					outputPath: segmentsPath(id),
				})
				const record: TranscriptRecord = { id, between, target, startedAt: started.startedAt }
				await writeRecord(record)
				recording = record
				const startedAt = Date.parse(started.startedAt)
				setPhase({ state: 'recording', startedAt })
				tray = showRecordingTray({
					startedAt,
					onStop: () => void finish(true),
					onOpen: showShell,
				})
				popup?.window.close()
			}),
	}

	const open = () => {
		if (popup) {
			popup.window.focus()
			return
		}
		const shell = options.getShell()
		popup = openPopup(handlers, {
			center: shell && !shell.window.isDestroyed() ? shell.window.getBounds() : undefined,
			onClosed: () => {
				popup = undefined
				void stopMonitor()
			},
		})
	}

	app.on('before-quit', (event) => {
		if (quitting || !helper.running) return
		event.preventDefault()
		quitting = true
		const record = recording
		recording = undefined
		void (async () => {
			if (record) {
				record.durationSec = Math.round((Date.now() - Date.parse(record.startedAt)) / 1000)
				await writeRecord(record).catch(noop)
			}
			await helper.shutdown()
		})().finally(() => app.quit())
	})

	return {
		phase: () => phase,
		onPhase: (listener) => {
			phaseListeners.add(listener)
			return () => phaseListeners.delete(listener)
		},
		toggle: () => {
			if (phase.state === 'recording') void finish(true)
			else if (phase.state === 'idle') open()
		},
		retryPending: async () => {
			for (const record of await pendingRecords()) {
				notifier.show({
					key: noticeKey(record),
					title: 'A call transcript was not saved',
					actionLabel: 'Retry',
					onAction: () => void retry(record),
				})
			}
		},
	}
}

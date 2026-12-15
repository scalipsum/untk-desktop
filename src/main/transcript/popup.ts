import { BrowserWindow, ipcMain, screen, type BaseWindow, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import {
	TRANSCRIPT_REQUESTS,
	type AudioSource,
	type ModelStatus,
	type SourceIssue,
	type TranscriptApi,
	type TranscriptRequest,
} from '../../shared/transcript'
import { rendererUrl } from '../renderer'
import { TITLEBAR_HEIGHT } from '../shell'

export type PopupHandlers = {
	[K in Exclude<TranscriptRequest, 'resize' | 'close'>]: (
		...args: Parameters<TranscriptApi[K]>
	) => ReturnType<TranscriptApi[K]>
}

export type Popup = {
	window: BrowserWindow
	hold: <T>(task: Promise<T>) => Promise<T>
	holdUntilFocus: () => void
	level: (source: AudioSource, rms: number) => void
	model: (status: ModelStatus) => void
	issue: (issue: SourceIssue) => void
}

const WIDTH = 380
const MIN_HEIGHT = 280
const MAX_HEIGHT = 600
const GAP = 4
const RIGHT_INSET = 10

export function openPopup(
	handlers: PopupHandlers,
	options: { parent?: BaseWindow; onClosed: (byBlur: boolean) => void },
): Popup {
	const parent = options.parent && !options.parent.isDestroyed() ? options.parent : undefined
	const window = new BrowserWindow({
		width: WIDTH,
		height: MIN_HEIGHT,
		parent,
		frame: false,
		transparent: true,
		hasShadow: true,
		resizable: false,
		minimizable: false,
		maximizable: false,
		fullscreenable: false,
		show: false,
		webPreferences: {
			preload: join(__dirname, '../preload/transcript.cjs'),
			sandbox: true,
			contextIsolation: true,
		},
	})
	const contents = window.webContents
	let held = 0
	let heldUntilFocus = false
	let closedByBlur = false

	const place = (height: number) => {
		const clamped = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, height)))
		const anchor = parent?.getContentBounds()
		const area = screen.getDisplayMatching(anchor ?? window.getBounds()).workArea
		const x = anchor
			? anchor.x + anchor.width - RIGHT_INSET - WIDTH
			: area.x + (area.width - WIDTH) / 2
		const y = anchor ? anchor.y + TITLEBAR_HEIGHT + GAP : area.y + 80
		window.setBounds({
			x: Math.round(Math.min(Math.max(x, area.x), area.x + area.width - WIDTH)),
			y: Math.round(Math.min(Math.max(y, area.y), area.y + area.height - clamped)),
			width: WIDTH,
			height: clamped,
		})
		window.invalidateShadow()
	}

	const all: TranscriptApi = {
		...handlers,
		resize: async (height: number) => {
			place(height)
			if (!window.isVisible()) window.show()
		},
		close: async () => window.close(),
	} as unknown as TranscriptApi

	const registered = TRANSCRIPT_REQUESTS.map((name) => {
		const channel = `transcript:${name}`
		const handler = all[name] as (...args: unknown[]) => Promise<unknown>
		ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
			if (event.sender !== contents) throw new Error('Unexpected sender')
			return handler(...args)
		})
		return channel
	})

	contents.on('will-navigate', (event) => event.preventDefault())
	contents.setWindowOpenHandler(() => ({ action: 'deny' }))
	window.on('focus', () => {
		heldUntilFocus = false
	})
	window.on('blur', () => {
		if (held || heldUntilFocus || window.isDestroyed()) return
		closedByBlur = true
		window.close()
	})
	window.on('closed', () => {
		for (const channel of registered) ipcMain.removeHandler(channel)
		options.onClosed(closedByBlur)
	})

	place(MIN_HEIGHT)
	void contents.loadURL(rendererUrl('transcript'))

	const send = (channel: string, payload: unknown) => {
		if (!window.isDestroyed() && !contents.isLoading()) contents.send(channel, payload)
	}

	return {
		window,
		hold: async (task) => {
			held++
			try {
				return await task
			} finally {
				held--
				if (!held && !window.isDestroyed() && !window.isFocused()) window.focus()
			}
		},
		holdUntilFocus: () => {
			heldUntilFocus = true
		},
		level: (source, rms) => send('transcript:level', { source, rms }),
		model: (status) => send('transcript:model', status),
		issue: (issue) => send('transcript:issue', issue),
	}
}

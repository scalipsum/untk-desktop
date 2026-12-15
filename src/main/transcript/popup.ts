import { BrowserWindow, ipcMain, type IpcMainInvokeEvent, type Rectangle } from 'electron'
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

export type PopupHandlers = {
	[K in TranscriptRequest]: (...args: Parameters<TranscriptApi[K]>) => ReturnType<TranscriptApi[K]>
}

export type Popup = {
	window: BrowserWindow
	level: (source: AudioSource, rms: number) => void
	model: (status: ModelStatus) => void
	issue: (issue: SourceIssue) => void
}

export function openPopup(
	handlers: PopupHandlers,
	options: { center?: Rectangle; onClosed: () => void },
): Popup {
	const width = 440
	const height = 680
	const center = options.center
	const window = new BrowserWindow({
		width,
		height,
		x: center ? Math.round(center.x + (center.width - width) / 2) : undefined,
		y: center ? Math.round(center.y + Math.min(80, (center.height - height) / 2)) : undefined,
		title: 'Call Transcript',
		resizable: false,
		minimizable: false,
		maximizable: false,
		fullscreenable: false,
		backgroundColor: '#1c1c1c',
		show: false,
		webPreferences: {
			preload: join(__dirname, '../preload/transcript.cjs'),
			sandbox: true,
			contextIsolation: true,
		},
	})
	const contents = window.webContents

	const registered = TRANSCRIPT_REQUESTS.map((name) => {
		const channel = `transcript:${name}`
		const handler = handlers[name] as (...args: unknown[]) => Promise<unknown>
		ipcMain.handle(channel, (event: IpcMainInvokeEvent, ...args: unknown[]) => {
			if (event.sender !== contents) throw new Error('Unexpected sender')
			return handler(...args)
		})
		return channel
	})

	contents.on('will-navigate', (event) => event.preventDefault())
	contents.setWindowOpenHandler(() => ({ action: 'deny' }))
	window.once('ready-to-show', () => window.show())
	window.on('closed', () => {
		for (const channel of registered) ipcMain.removeHandler(channel)
		options.onClosed()
	})

	void contents.loadURL(rendererUrl('transcript'))

	const send = (channel: string, payload: unknown) => {
		if (!window.isDestroyed() && !contents.isLoading()) contents.send(channel, payload)
	}

	return {
		window,
		level: (source, rms) => send('transcript:level', { source, rms }),
		model: (status) => send('transcript:model', status),
		issue: (issue) => send('transcript:issue', issue),
	}
}

import { contextBridge, ipcRenderer } from 'electron'
import { TRANSCRIPT_REQUESTS, type TranscriptApi } from '../shared/transcript'

const requests = Object.fromEntries(
	TRANSCRIPT_REQUESTS.map((name) => [
		name,
		(...args: unknown[]) => ipcRenderer.invoke(`transcript:${name}`, ...args),
	]),
)

const subscribe =
	<T>(channel: string) =>
	(listener: (payload: T) => void) => {
		ipcRenderer.on(channel, (_event, payload: T) => listener(payload))
	}

const api = {
	...requests,
	onLevel: (listener: (source: 'mic' | 'system', rms: number) => void) =>
		subscribe<{ source: 'mic' | 'system'; rms: number }>('transcript:level')(({ source, rms }) =>
			listener(source, rms),
		),
	onModel: subscribe('transcript:model'),
	onIssue: subscribe('transcript:issue'),
} as TranscriptApi

contextBridge.exposeInMainWorld('untk', api)

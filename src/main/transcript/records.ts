import { app } from 'electron'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { SaveTarget } from '../../shared/transcript'
import type { Segment } from './document'

export type TranscriptRecord = {
	id: string
	between: string[]
	target: SaveTarget
	startedAt: string
	durationSec?: number
}

export const transcriptsDir = () => join(app.getPath('userData'), 'transcripts')

export const segmentsPath = (id: string) => join(transcriptsDir(), `${id}.jsonl`)

const recordPath = (id: string) => join(transcriptsDir(), `${id}.json`)

export function newRecordId(now = new Date()) {
	return now.toISOString().replace(/[:.]/g, '-')
}

export async function writeRecord(record: TranscriptRecord) {
	await mkdir(transcriptsDir(), { recursive: true })
	await writeFile(recordPath(record.id), JSON.stringify(record))
}

export async function removeRecord(id: string) {
	await rm(recordPath(id), { force: true })
	await rm(segmentsPath(id), { force: true })
}

export async function readSegments(id: string): Promise<Segment[]> {
	let raw = ''
	try {
		raw = await readFile(segmentsPath(id), 'utf8')
	} catch {
		return []
	}
	const segments: Segment[] = []
	for (const line of raw.split('\n')) {
		if (!line.trim()) continue
		try {
			const value = JSON.parse(line) as Segment
			if (typeof value.text === 'string' && value.text.trim()) segments.push(value)
		} catch {
			continue
		}
	}
	return segments.sort((a, b) => a.start - b.start)
}

export async function pendingRecords(): Promise<TranscriptRecord[]> {
	let names: string[] = []
	try {
		names = await readdir(transcriptsDir())
	} catch {
		return []
	}
	const records: TranscriptRecord[] = []
	for (const name of names.filter((n) => n.endsWith('.json'))) {
		try {
			records.push(JSON.parse(await readFile(join(transcriptsDir(), name), 'utf8')))
		} catch {
			continue
		}
	}
	return records
}

const settingsPath = () => join(app.getPath('userData'), 'call-transcript.json')

const RECENT_NAMES_MAX = 30

type Settings = { target: SaveTarget | null; names: string[] }

export async function loadSettings(): Promise<Settings> {
	try {
		const raw = JSON.parse(await readFile(settingsPath(), 'utf8')) as Partial<Settings>
		const target = raw.target && typeof raw.target.parentTitle === 'string' ? raw.target : null
		const names = Array.isArray(raw.names)
			? raw.names.filter((name): name is string => typeof name === 'string')
			: []
		return { target, names }
	} catch {
		return { target: null, names: [] }
	}
}

let settingsQueue: Promise<unknown> = Promise.resolve()

function withSettingsLock<T>(task: () => Promise<T>): Promise<T> {
	const run = settingsQueue.then(task, task)
	settingsQueue = run.catch(() => undefined)
	return run
}

async function updateSettings(change: (current: Settings) => Partial<Settings>) {
	await withSettingsLock(async () => {
		const current = await loadSettings()
		await mkdir(app.getPath('userData'), { recursive: true })
		await writeFile(settingsPath(), JSON.stringify({ ...current, ...change(current) }))
	})
}

export async function saveTarget(target: SaveTarget) {
	const folder: SaveTarget = { ...target }
	delete folder.newDocumentTitle
	await updateSettings(() => ({ target: folder }))
}

export async function rememberNames(names: string[]) {
	await updateSettings(({ names: previous }) => {
		const seen = new Set<string>()
		const merged = [...names, ...previous].filter((name) => {
			const key = name.trim().toLowerCase()
			if (!key || seen.has(key)) return false
			seen.add(key)
			return true
		})
		return { names: merged.slice(0, RECENT_NAMES_MAX) }
	})
}

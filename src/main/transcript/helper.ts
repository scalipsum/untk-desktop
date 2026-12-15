import { app } from 'electron'
import { log } from '../log'
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { AudioSource, InputDevice, PermissionState } from '../../shared/transcript'

export type HelperCommand =
	| { cmd: 'list-devices' }
	| { cmd: 'permissions' }
	| { cmd: 'request-permissions'; mic: boolean; system: boolean }
	| { cmd: 'prepare'; locale?: string }
	| { cmd: 'levels-only'; micDeviceId: string | null }
	| { cmd: 'start'; micDeviceId: string | null; outputPath: string; locale?: string }
	| { cmd: 'stop' }

type WithId = { id?: string }

export type DevicesEvent = WithId & { type: 'devices'; devices: InputDevice[] }
export type PermissionsEvent = WithId & {
	type: 'permissions'
	mic: PermissionState
	system: PermissionState
}
export type PreparedEvent = WithId & { type: 'prepared'; locale: string }
export type StartedEvent = WithId & {
	type: 'started'
	mode: 'levels' | 'record'
	startedAt: string
	transcriptPath?: string
	locale?: string
	sources: { mic: { deviceId: string; name: string } | null; system: boolean }
}
export type StoppedEvent = WithId & {
	type: 'stopped'
	mode?: 'levels' | 'record' | null
	transcriptPath?: string | null
	reason: 'requested' | 'error' | 'shutdown' | 'not-running'
}
export type ErrorEvent = WithId & {
	type: 'error'
	code: string
	message: string
	fatal: boolean
	source?: AudioSource
}

export type HelperEvent =
	| { type: 'ready'; version: number; pid: number }
	| DevicesEvent
	| PermissionsEvent
	| PreparedEvent
	| StartedEvent
	| StoppedEvent
	| ErrorEvent
	| { type: 'level'; source: AudioSource; rms: number }
	| { type: 'assets'; locale: string; state: 'downloading' | 'installed'; progress: number }
	| {
			type: 'segment'
			source: AudioSource
			start: number
			end: number
			text: string
			final: boolean
	  }

type Responses = {
	'list-devices': DevicesEvent
	permissions: PermissionsEvent
	'request-permissions': PermissionsEvent
	prepare: PreparedEvent
	'levels-only': StartedEvent
	start: StartedEvent
	stop: StoppedEvent
}

const RESPONSE_TYPE: { [K in keyof Responses]: Responses[K]['type'] } = {
	'list-devices': 'devices',
	permissions: 'permissions',
	'request-permissions': 'permissions',
	prepare: 'prepared',
	'levels-only': 'started',
	start: 'started',
	stop: 'stopped',
}

export class HelperError extends Error {
	constructor(
		readonly code: string,
		message: string,
	) {
		super(`${code}: ${message}`)
	}
}

type Pending = {
	cmd: HelperCommand['cmd']
	resolve: (event: HelperEvent) => void
	reject: (error: Error) => void
	timer?: ReturnType<typeof setTimeout>
	arm?: () => void
}

export type CommandTimeouts = Partial<Record<HelperCommand['cmd'], number>>

export const DEFAULT_TIMEOUTS: CommandTimeouts = {
	start: 30_000,
	'levels-only': 30_000,
	prepare: 120_000,
	'request-permissions': 180_000,
}

const READY_TIMEOUT_MS = 10_000
const EXIT_TIMEOUT_MS = 15_000

export function helperPath() {
	return app.isPackaged
		? join(process.resourcesPath, '..', 'MacOS', 'untk-transcriber')
		: join(app.getAppPath(), 'native', 'transcriber', 'dist', 'untk-transcriber')
}

export class TranscriberHelper {
	private child?: ChildProcessWithoutNullStreams
	private ready?: Promise<void>
	private pending = new Map<string, Pending>()
	private nextId = 1
	private stopping = false
	private eventListeners = new Set<(event: HelperEvent) => void>()
	private crashListeners = new Set<() => void>()
	private timeouts: CommandTimeouts

	constructor(timeouts: CommandTimeouts = {}) {
		this.timeouts = { ...DEFAULT_TIMEOUTS, ...timeouts }
	}

	get running() {
		return !!this.child
	}

	onEvent(listener: (event: HelperEvent) => void) {
		this.eventListeners.add(listener)
	}

	onCrash(listener: () => void) {
		this.crashListeners.add(listener)
	}

	async request<C extends HelperCommand>(
		command: C,
		timeoutMs?: number,
	): Promise<Responses[C['cmd']]> {
		await this.ensure()
		const id = String(this.nextId++)
		return new Promise((resolve, reject) => {
			const entry: Pending = {
				cmd: command.cmd,
				resolve: resolve as (event: HelperEvent) => void,
				reject,
			}
			const limit = timeoutMs ?? this.timeouts[command.cmd]
			if (limit) {
				entry.arm = () => {
					clearTimeout(entry.timer)
					entry.timer = setTimeout(() => {
						this.pending.delete(id)
						reject(
							new HelperError(
								'timeout',
								`${command.cmd} got no response for ${Math.round(limit / 1000)}s`,
							),
						)
					}, limit)
				}
				entry.arm()
			}
			this.pending.set(id, entry)
			this.write({ ...command, id })
		})
	}

	async shutdown() {
		const child = this.child
		if (!child) return
		this.stopping = true
		const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()))
		child.stdin.end()
		const timer = setTimeout(() => child.kill('SIGKILL'), EXIT_TIMEOUT_MS)
		await exited
		clearTimeout(timer)
	}

	private ensure() {
		this.ready ??= this.spawn()
		return this.ready
	}

	private spawn() {
		return new Promise<void>((resolve, reject) => {
			const child = spawn(helperPath(), [], { stdio: ['pipe', 'pipe', 'pipe'] })
			this.child = child
			this.stopping = false
			const timer = setTimeout(() => {
				reject(new HelperError('spawn_failed', 'untk-transcriber did not become ready'))
				child.kill('SIGKILL')
			}, READY_TIMEOUT_MS)

			createInterface({ input: child.stdout }).on('line', (line) => {
				const event = parse(line)
				if (!event) return
				if (event.type === 'ready') {
					clearTimeout(timer)
					resolve()
					return
				}
				this.dispatch(event)
			})
			createInterface({ input: child.stderr }).on('line', (line) => log.info('[transcriber]', line))
			child.stdin.on('error', (error) => log.warn('[transcriber] stdin', error.message))
			child.on('error', (error) => {
				clearTimeout(timer)
				if (child.pid === undefined) {
					this.child = undefined
					this.ready = undefined
				}
				reject(new HelperError('spawn_failed', error.message))
			})
			child.on('exit', (code, signal) => {
				clearTimeout(timer)
				const expected = this.stopping
				this.child = undefined
				this.ready = undefined
				this.stopping = false
				reject(new HelperError('spawn_failed', `untk-transcriber exited (${code ?? signal})`))
				for (const [id, entry] of this.pending) {
					clearTimeout(entry.timer)
					entry.reject(new HelperError('helper_exited', 'untk-transcriber exited'))
					this.pending.delete(id)
				}
				if (!expected) {
					log.warn('[transcriber] exited unexpectedly', code ?? signal)
					for (const listener of this.crashListeners) listener()
				}
			})
		})
	}

	private dispatch(event: HelperEvent) {
		const id = 'id' in event ? event.id : undefined
		const entry = id ? this.pending.get(id) : undefined
		if (id && entry) {
			if (event.type === RESPONSE_TYPE[entry.cmd]) {
				this.settle(id, entry, () => entry.resolve(event))
			} else if (event.type === 'error' && (event.fatal || !event.source)) {
				this.settle(id, entry, () => entry.reject(new HelperError(event.code, event.message)))
			}
		}
		if (event.type === 'stopped') {
			for (const [pendingId, other] of this.pending) {
				if (other.cmd === 'start' || other.cmd === 'levels-only')
					this.settle(pendingId, other, () =>
						other.reject(new HelperError('cancelled', `${other.cmd} was stopped`)),
					)
			}
		}
		if (event.type === 'assets')
			for (const other of this.pending.values()) if (other.cmd === 'prepare') other.arm?.()
		for (const listener of this.eventListeners) listener(event)
	}

	private settle(id: string, entry: Pending, fn: () => void) {
		clearTimeout(entry.timer)
		this.pending.delete(id)
		fn()
	}

	private write(message: object) {
		this.child?.stdin.write(`${JSON.stringify(message)}\n`)
	}
}

function parse(line: string): HelperEvent | undefined {
	try {
		const value = JSON.parse(line) as HelperEvent
		return value && typeof value.type === 'string' ? value : undefined
	} catch {
		return undefined
	}
}

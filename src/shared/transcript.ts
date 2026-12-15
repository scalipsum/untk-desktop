export type AudioSource = 'mic' | 'system'

export type PermissionState = 'granted' | 'denied' | 'restricted' | 'undetermined' | 'unknown'

export type Permissions = Record<AudioSource, PermissionState>

export type InputDevice = {
	id: string
	name: string
	transport: string
	isDefault: boolean
}

export type FolderNode = {
	id: string
	kind: 'folder' | 'document'
	title: string
	parentId: string | null
}

export type SaveTarget = {
	parentId: string | null
	parentTitle: string
	meetings?: boolean
	newDocumentTitle?: string
}

export const MEETINGS_TITLE = 'Meetings'

export const MEETINGS_TARGET: SaveTarget = {
	parentId: null,
	parentTitle: MEETINGS_TITLE,
	meetings: true,
}

export type RecordRequest = {
	between: string[]
	micDeviceId: string | null
	target: SaveTarget
}

export type ModelStatus =
	| { state: 'downloading'; progress: number; locale: string }
	| { state: 'installed' }
	| { state: 'failed'; code: string }

export type SourceIssue = { source: AudioSource; code: string }

export type SignInResult = 'ok' | 'cancelled' | 'denied' | 'failed'

export type TranscriptApi = {
	init: () => Promise<{
		signedIn: boolean
		me: string
		target: SaveTarget | null
		recentNames: string[]
	}>
	permissions: () => Promise<Permissions>
	requestPermissions: (sources: Record<AudioSource, boolean>) => Promise<Permissions>
	openSettings: (source: AudioSource) => Promise<void>
	signIn: () => Promise<SignInResult>
	listFolder: (parentId: string | null) => Promise<FolderNode[]>
	createFolder: (parent: SaveTarget, title: string) => Promise<FolderNode>
	devices: () => Promise<InputDevice[]>
	monitor: (micDeviceId: string | null) => Promise<void>
	prepare: () => Promise<void>
	record: (request: RecordRequest) => Promise<void>
	rememberTarget: (target: SaveTarget) => Promise<void>
	resize: (height: number) => Promise<void>
	close: () => Promise<void>
	onLevel: (listener: (source: AudioSource, rms: number) => void) => void
	onModel: (listener: (status: ModelStatus) => void) => void
	onIssue: (listener: (issue: SourceIssue) => void) => void
}

export type TranscriptRequest = Exclude<keyof TranscriptApi, `on${string}`>

export const TRANSCRIPT_REQUESTS = [
	'init',
	'permissions',
	'requestPermissions',
	'openSettings',
	'signIn',
	'listFolder',
	'createFolder',
	'devices',
	'monitor',
	'prepare',
	'record',
	'rememberTarget',
	'resize',
	'close',
] as const satisfies readonly TranscriptRequest[]

export type TranscriptPhase =
	| { state: 'idle' }
	| { state: 'recording'; startedAt: number }
	| { state: 'stopping' }
	| { state: 'summarizing' }
	| { state: 'saving' }
	| { state: 'saved' }

export type TranscriptStatus = { phase: TranscriptPhase; setupOpen: boolean }

export type TitlebarState = {
	title: string
	fullscreen: boolean
	focused: boolean
	transcript: TranscriptStatus | null
}

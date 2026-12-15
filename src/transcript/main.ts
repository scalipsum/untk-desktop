import {
	MEETINGS_TARGET,
	type AudioSource,
	type FolderNode,
	type PermissionState,
	type Permissions,
	type SaveTarget,
	type TranscriptApi,
} from '../shared/transcript'

const api = (window as unknown as { untk: TranscriptApi }).untk

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T

const SOURCES: AudioSource[] = ['mic', 'system']
const STATUS_LABEL: Record<PermissionState, string> = {
	granted: 'Allowed',
	denied: 'Denied',
	restricted: 'Restricted',
	undetermined: 'Not set',
	unknown: 'Unknown',
}
const ISSUE_TEXT: Record<string, string> = {
	mic_permission_denied: 'Not hearing your mic: microphone access is denied.',
	system_permission_denied: 'Not hearing the call: system audio recording is denied.',
	device_not_found: 'That microphone is no longer connected.',
	no_input_device: 'This Mac has no microphone.',
	system_tap_failed: 'Not hearing the call: system audio could not be captured.',
}
const START_ERROR_TEXT: Record<string, string> = {
	transcriber_unavailable: 'Call Transcript needs macOS 26 or later.',
	locale_unsupported: 'Your system language is not supported for on-device transcription.',
	assets_failed: 'The speech model could not be downloaded. Check your connection.',
	capture_failed: 'Neither the microphone nor system audio could be captured.',
}

const usable = (state: PermissionState) => state === 'granted' || state === 'unknown'

const show = (id: string) => {
	for (const section of ['loading', 'permissions', 'setup']) $(section).hidden = section !== id
}

const errorCode = (error: unknown) =>
	Object.keys(START_ERROR_TEXT).find((code) => String(error).includes(`${code}:`)) ?? ''

function setError(id: string, message: string | undefined) {
	const node = $(id)
	node.hidden = !message
	node.textContent = message ?? ''
}

function renderPermissions(permissions: Permissions) {
	for (const source of SOURCES) {
		const state = permissions[source]
		const status = $(`perm-${source}`)
		status.textContent = STATUS_LABEL[state]
		status.className = `status ${state}`
		$(`settings-${source}`).hidden = state !== 'denied' && state !== 'restricted'
	}
	$<HTMLButtonElement>('perm-continue').disabled = !SOURCES.some((s) => usable(permissions[s]))
}

async function start() {
	const { permissions, signedIn } = await api.init()
	if (SOURCES.every((source) => usable(permissions[source]))) {
		await setup(signedIn)
		return
	}
	show('permissions')
	renderPermissions(permissions)
	const request = {
		mic: permissions.mic === 'undetermined',
		system: permissions.system === 'undetermined',
	}
	if (!request.mic && !request.system) return
	const granted = await api.requestPermissions(request)
	renderPermissions(granted)
	if (SOURCES.every((source) => usable(granted[source]))) await setup(signedIn)
}

for (const source of SOURCES) {
	$(`settings-${source}`).addEventListener('click', () => void api.openSettings(source))
}
$('perm-recheck').addEventListener('click', async () => {
	const { permissions, signedIn } = await api.init()
	renderPermissions(permissions)
	if (SOURCES.every((source) => usable(permissions[source]))) await setup(signedIn)
})
$('perm-continue').addEventListener('click', async () => {
	const { signedIn } = await api.init()
	await setup(signedIn)
})

let target: SaveTarget | undefined
let signedIn = false
const children = new Map<string | null, FolderNode[]>()
const expanded = new Set<string>()

function refreshRecord() {
	$<HTMLButtonElement>('record').disabled = !signedIn || !target
}

function selectTarget(next: SaveTarget) {
	target = next
	renderTree()
	refreshRecord()
}

async function loadChildren(parentId: string | null) {
	try {
		children.set(parentId, await api.listFolder(parentId))
		setError('docs-error', undefined)
	} catch {
		setError('docs-error', 'Could not load your Docs folders.')
	}
}

function nodeRow(text: string, depth: number, selected: boolean, twisty: string, hint = '') {
	const row = document.createElement('div')
	row.className = `node${selected ? ' selected' : ''}`
	row.style.paddingLeft = `${6 + depth * 14}px`
	const toggle = document.createElement('span')
	toggle.className = 'twisty'
	toggle.textContent = twisty
	const label = document.createElement('span')
	label.textContent = text
	row.append(toggle, label)
	if (hint) {
		const extra = document.createElement('span')
		extra.className = 'hint'
		extra.textContent = hint
		row.append(extra)
	}
	return { row, toggle }
}

function pendingDocumentRow(parentId: string | null, depth: number, rows: HTMLElement[]) {
	if (!target?.newDocumentTitle || target.parentId !== parentId || target.meetings) return
	rows.push(nodeRow(`📄 ${target.newDocumentTitle}`, depth, true, '', ' (new)').row)
}

function renderLevel(parentId: string | null, depth: number, rows: HTMLElement[]) {
	pendingDocumentRow(parentId, depth, rows)
	for (const node of children.get(parentId) ?? []) {
		const isOpen = expanded.has(node.id)
		const selected = !target?.newDocumentTitle && !target?.meetings && target?.parentId === node.id
		const icon = node.kind === 'folder' ? '📁' : '📄'
		const { row, toggle } = nodeRow(`${icon} ${node.title}`, depth, selected, isOpen ? '▾' : '▸')
		row.addEventListener('click', () =>
			selectTarget({ parentId: node.id, parentTitle: node.title }),
		)
		toggle.addEventListener('click', async (event) => {
			event.stopPropagation()
			if (isOpen) expanded.delete(node.id)
			else {
				expanded.add(node.id)
				if (!children.has(node.id)) await loadChildren(node.id)
			}
			renderTree()
		})
		rows.push(row)
		if (isOpen) renderLevel(node.id, depth + 1, rows)
	}
}

function renderTree() {
	const rows: HTMLElement[] = []
	const hasMeetings = (children.get(null) ?? []).some(
		(node) => node.kind === 'folder' && node.title === MEETINGS_TARGET.parentTitle,
	)
	if (!hasMeetings) {
		const { row } = nodeRow(
			`📁 ${MEETINGS_TARGET.parentTitle}`,
			0,
			!!target?.meetings && !target.newDocumentTitle,
			'',
			' (created on first save)',
		)
		row.addEventListener('click', () => selectTarget(MEETINGS_TARGET))
		rows.push(row)
		if (target?.meetings && target.newDocumentTitle)
			rows.push(nodeRow(`📄 ${target.newDocumentTitle}`, 1, true, '', ' (new)').row)
	}
	renderLevel(null, 0, rows)
	$('tree').replaceChildren(...rows)
}

async function loadDocs() {
	$('signed-out').hidden = signedIn
	$('signed-in').hidden = !signedIn
	refreshRecord()
	if (!signedIn) return
	await loadChildren(null)
	const meetings = (children.get(null) ?? []).find(
		(node) => node.kind === 'folder' && node.title === MEETINGS_TARGET.parentTitle,
	)
	if (!target || target.meetings)
		target = meetings ? { parentId: meetings.id, parentTitle: meetings.title } : MEETINGS_TARGET
	renderTree()
	refreshRecord()
}

$('sign-in').addEventListener('click', async () => {
	const button = $<HTMLButtonElement>('sign-in')
	button.disabled = true
	try {
		signedIn = await api.signIn()
		setError('docs-error', undefined)
	} catch {
		setError('docs-error', 'Sign-in to Docs did not complete.')
	}
	button.disabled = false
	await loadDocs()
})

let naming: 'folder' | 'document' | undefined

function startNaming(kind: 'folder' | 'document') {
	naming = kind
	$('create-row').hidden = true
	$('name-row').hidden = false
	const input = $<HTMLInputElement>('name-input')
	input.value = ''
	input.placeholder = kind === 'folder' ? 'Folder name' : 'Document title'
	input.focus()
}

function stopNaming() {
	naming = undefined
	$('create-row').hidden = false
	$('name-row').hidden = true
}

async function confirmName() {
	const title = $<HTMLInputElement>('name-input').value.trim()
	if (!title || !naming) return
	const base = target ?? MEETINGS_TARGET
	if (naming === 'document') {
		stopNaming()
		selectTarget({ ...base, newDocumentTitle: title })
		return
	}
	const parentId = base.meetings ? null : base.parentId
	try {
		const folder = await api.createFolder(parentId, title)
		children.set(parentId, [...(children.get(parentId) ?? []), folder])
		if (parentId) expanded.add(parentId)
		stopNaming()
		selectTarget({ parentId: folder.id, parentTitle: folder.title })
	} catch {
		setError('docs-error', 'Could not create the folder.')
	}
}

$('new-folder').addEventListener('click', () => startNaming('folder'))
$('new-document').addEventListener('click', () => startNaming('document'))
$('name-cancel').addEventListener('click', stopNaming)
$('name-ok').addEventListener('click', () => void confirmName())
$('name-input').addEventListener('keydown', (event) => {
	if (event.key === 'Enter') void confirmName()
	if (event.key === 'Escape') stopNaming()
})

const micSelect = $<HTMLSelectElement>('mic')
const selectedMic = () => micSelect.value || null

async function loadDevices() {
	const devices = await api.devices().catch(() => [])
	micSelect.replaceChildren(
		...devices.map((device) => {
			const option = document.createElement('option')
			option.value = device.id
			option.textContent = device.isDefault ? `${device.name} (default)` : device.name
			option.selected = device.isDefault
			return option
		}),
	)
}

async function monitor() {
	setError('source-issue', undefined)
	await api.monitor(selectedMic()).catch(() => undefined)
}

micSelect.addEventListener('change', () => void monitor())

api.onLevel((source, rms) => {
	const db = 20 * Math.log10(Math.max(rms, 1e-5))
	const fill = Math.min(1, Math.max(0, (db + 60) / 60))
	$(`meter-${source}`).style.width = `${Math.round(fill * 100)}%`
})

api.onIssue(({ code }) => {
	const text = ISSUE_TEXT[code]
	if (text) setError('source-issue', text)
})

api.onModel((status) => {
	const model = $('model')
	if (status.state === 'downloading')
		model.textContent = `Downloading the speech model… ${Math.round(status.progress * 100)}%`
	else if (status.state === 'installed') model.textContent = 'Speech model ready.'
	else model.textContent = START_ERROR_TEXT[status.code] ?? 'The speech model is not available.'
})

let setupDone = false

async function setup(isSignedIn: boolean) {
	if (setupDone) return
	setupDone = true
	signedIn = isSignedIn
	show('setup')
	await loadDevices()
	void monitor()
	void api.prepare()
	await loadDocs()
}

$('record').addEventListener('click', async () => {
	if (!target) return
	const button = $<HTMLButtonElement>('record')
	button.disabled = true
	button.textContent = 'Starting…'
	setError('record-error', undefined)
	const between = $<HTMLInputElement>('between')
		.value.split(',')
		.map((name) => name.trim())
		.filter(Boolean)
	try {
		await api.record({ between, micDeviceId: selectedMic(), target })
	} catch (error) {
		setError('record-error', START_ERROR_TEXT[errorCode(error)] ?? 'Recording could not start.')
		button.textContent = 'Record'
		refreshRecord()
		void monitor()
	}
})

start().catch(() => {
	show('setup')
	setError('record-error', 'The transcription helper could not start.')
})

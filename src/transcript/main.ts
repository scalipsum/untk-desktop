import { icon, type IconName } from '../shared/icons'
import {
	MEETINGS_TARGET,
	MEETINGS_TITLE,
	type AudioSource,
	type FolderNode,
	type InputDevice,
	type ModelStatus,
	type PermissionState,
	type Permissions,
	type SaveTarget,
	type TranscriptApi,
} from '../shared/transcript'

const api = (window as unknown as { untk: TranscriptApi }).untk
const root = document.getElementById('popup')!

type Child = Node | string | null | undefined | false
type Props = Record<string, string | boolean | ((event: Event) => void) | undefined>

function h(tag: string, props: Props = {}, ...children: Child[]) {
	const node = document.createElement(tag)
	for (const [key, value] of Object.entries(props)) {
		if (value === undefined || value === false) continue
		if (typeof value === 'function') node.addEventListener(key, value)
		else if (key === 'class') node.className = String(value)
		else if (value === true) node.setAttribute(key, '')
		else node.setAttribute(key, value)
	}
	for (const child of children) if (child) node.append(child)
	return node
}

const SOURCES: AudioSource[] = ['mic', 'system']
const POLL_MS = 2_000
const ADVANCE_MS = 600
const NO_SIGNAL_MS = 6_000
const SIGNAL_RMS = 0.003

const START_ERRORS: Record<string, string> = {
	transcriber_unavailable: 'On-device transcription is not available on this Mac.',
	locale_unsupported: 'Your language is not supported for on-device transcription yet.',
	assets_failed: 'Could not download the speech model. Connect to the internet and try again.',
	invalid_output_path: 'Could not write the transcript on this Mac. Check your disk space.',
	write_failed: 'Could not write the transcript on this Mac. Check your disk space.',
	timeout: 'The recorder did not respond. Try again.',
}
const START_ERROR_DEFAULT =
	'Could not start recording. Check your microphone and system audio, then try again.'
const TRANSPORT: Record<string, string> = {
	bluetooth: 'Bluetooth',
	usb: 'USB',
	display: 'Display',
	'built-in': 'Built-in',
	continuity: 'iPhone',
	virtual: 'Virtual',
	aggregate: 'Aggregate',
	thunderbolt: 'Thunderbolt',
}

type View = 'loading' | 'permissions' | 'ready' | 'location' | 'unsupported'
type DocsState = 'ok' | 'sign-in' | 'connecting' | 'expired' | 'denied'
type Inline = {
	kind: 'folder' | 'document'
	parent: SaveTarget
	pending: boolean
	error: boolean
}

const state = {
	view: 'loading' as View,
	permissions: { mic: 'undetermined', system: 'undetermined' } as Permissions,
	requesting: new Set<AudioSource>(),
	requested: new Set<AudioSource>(),
	signedIn: false,
	docs: 'sign-in' as DocsState,
	target: MEETINGS_TARGET,
	draft: MEETINGS_TARGET,
	meetingsExists: false,
	names: [] as string[],
	recentNames: [] as string[],
	devices: [] as InputDevice[],
	micId: null as string | null,
	menuOpen: false,
	model: null as ModelStatus | null,
	starting: false,
	startError: '',
	tree: 'loading' as 'loading' | 'ready' | 'error',
	children: new Map<string | null, FolderNode[]>(),
	expanded: new Set<string>(),
	inline: null as Inline | null,
}

const levels: Record<AudioSource, { value: number; last: number }> = {
	mic: { value: 0, last: 0 },
	system: { value: 0, last: 0 },
}
let monitorStartedAt = Date.now()
let advanceTimer: ReturnType<typeof setTimeout> | undefined

const usable = (source: AudioSource) => {
	const value = state.permissions[source]
	return value === 'granted' || (value === 'unknown' && state.requested.has(source))
}
const allowed = () => SOURCES.every(usable)

function button(
	label: Child,
	onClick: () => void,
	options: { variant?: string; iconName?: IconName; disabled?: boolean } = {},
) {
	const spinning = options.iconName === 'spinner'
	return h(
		'button',
		{
			type: 'button',
			class: `btn ${options.variant ?? ''}`.trim(),
			disabled: options.disabled,
			click: onClick,
		},
		options.iconName ? icon(options.iconName, 16, spinning ? 'spin' : '') : null,
		label,
	)
}

function header(title: string, back?: () => void) {
	return h(
		'div',
		{ class: 'p-head' },
		back
			? h(
					'button',
					{ type: 'button', class: 'icon-btn', 'aria-label': 'Back', click: back },
					icon('chevronLeft'),
				)
			: null,
		h('h3', {}, title),
	)
}

function closeButton() {
	return h(
		'button',
		{
			type: 'button',
			class: 'icon-btn p-close',
			'aria-label': 'Close',
			click: () => void api.close(),
		},
		icon('x'),
	)
}

function render() {
	const views: Record<View, () => Child[]> = {
		loading: () => [header('Call Transcript')],
		permissions: renderPermissions,
		ready: renderReady,
		location: renderLocation,
		unsupported: renderUnsupported,
	}
	const children = views[state.view]().filter((child): child is Node | string => !!child)
	root.replaceChildren(closeButton(), ...children)
	updateMeters()
}

function renderUnsupported() {
	return [
		header('Call Transcript'),
		h(
			'div',
			{ class: 'state-box' },
			h('div', { class: 'tile' }, icon('alert')),
			h('b', {}, 'Not available on this Mac'),
			h('p', {}, 'Call Transcript needs macOS 26 or later for on-device transcription.'),
		),
		button('Close', () => void api.close(), { variant: 'block' }),
	]
}

function permissionRow(source: AudioSource) {
	const value: PermissionState = state.permissions[source]
	let description = h(
		'span',
		{},
		source === 'mic'
			? 'Your side of the call, transcribed on this Mac.'
			: 'The other side of the call, transcribed on this Mac.',
	)
	let end: Node = h('div', { class: 'end' })
	let action: Node | null = null
	if (usable(source)) {
		end = h('div', { class: 'end' }, h('span', { class: 'ok' }, icon('check')), 'Allowed')
	} else if (state.requesting.has(source)) {
		end = h(
			'div',
			{ class: 'end' },
			button('Waiting…', () => undefined, { disabled: true, iconName: 'spinner' }),
		)
	} else if (value === 'denied') {
		description = h(
			'span',
			{ class: 'bad' },
			'Turned off in System Settings. Turn it on, then come back.',
		)
		action = h(
			'div',
			{ class: 'actions' },
			button('Open System Settings', () => void api.openSettings(source), {
				variant: 'sm',
				iconName: 'external',
			}),
		)
	} else if (value === 'restricted') {
		description = h('span', { class: 'bad' }, "Blocked by your Mac's administrator.")
	} else {
		end = h(
			'div',
			{ class: 'end' },
			button('Enable', () => void enable(source)),
		)
	}
	return h(
		'div',
		{ class: `perm${action ? ' stack' : ''}` },
		h('div', { class: 'tile' }, icon(source === 'mic' ? 'mic' : 'volume')),
		h(
			'div',
			{ class: 'txt' },
			h('b', {}, source === 'mic' ? 'Microphone' : 'System Audio'),
			description,
			action,
		),
		end,
	)
}

function renderPermissions() {
	return [
		header('Allow audio access'),
		h(
			'p',
			{ class: 'p-sub' },
			'Call Transcript listens on this Mac only. Audio is never uploaded or stored. Only the transcript is saved.',
		),
		permissionRow('mic'),
		permissionRow('system'),
		button('Continue', () => void enterReady(), {
			variant: 'primary lg block',
			disabled: !allowed(),
		}),
		h('p', { class: 'footer-note' }, 'Each permission is requested only when you press Enable.'),
	]
}

async function enable(source: AudioSource) {
	state.requesting.add(source)
	render()
	try {
		state.permissions = await api.requestPermissions({
			mic: source === 'mic',
			system: source === 'system',
		})
		state.requested.add(source)
	} finally {
		state.requesting.delete(source)
		onPermissions()
	}
}

function onPermissions() {
	if (state.view === 'permissions') {
		render()
		if (allowed()) {
			clearTimeout(advanceTimer)
			advanceTimer = setTimeout(() => void enterReady(), ADVANCE_MS)
		}
	} else if (
		(state.view === 'ready' || state.view === 'location') &&
		SOURCES.some((s) => ['denied', 'restricted'].includes(state.permissions[s]))
	) {
		state.view = 'permissions'
		render()
	}
}

async function pollPermissions() {
	if (state.requesting.size || state.view === 'loading' || state.view === 'unsupported') return
	try {
		const next = await api.permissions()
		if (JSON.stringify(next) === JSON.stringify(state.permissions)) return
		state.permissions = next
		onPermissions()
	} catch {
		return
	}
}

function saveToField() {
	if (!state.signedIn)
		return h(
			'button',
			{ type: 'button', class: 'field', click: () => void connect() },
			icon('file'),
			h('span', { class: 'grow ph' }, 'Not connected to UNTK Docs'),
			h('span', { class: 'meta' }, 'Connect'),
		)
	const target = state.target
	return h(
		'button',
		{ type: 'button', class: 'field', click: openLocation },
		icon(target.newDocumentTitle ? 'file' : 'folder'),
		h('span', { class: 'grow' }, target.newDocumentTitle || target.parentTitle),
		target.meetings && !state.meetingsExists
			? h('span', { class: 'meta' }, 'Created on first use')
			: null,
		icon('chevronRight'),
	)
}

function chipField() {
	const input = h('input', {
		type: 'text',
		list: 'recent-names',
		placeholder: state.names.length ? '' : 'Add names, press Enter',
		'aria-label': 'Between',
	}) as HTMLInputElement
	const chosen = new Set(state.names.map((name) => name.toLowerCase()))
	const suggestions = h(
		'datalist',
		{ id: 'recent-names' },
		...state.recentNames
			.filter((name) => !chosen.has(name.toLowerCase()))
			.map((name) => h('option', { value: name })),
	)
	const commit = () => {
		const parts = input.value
			.split(/[,\n]/)
			.map((part) => part.trim())
			.filter(Boolean)
		if (!parts.length) return false
		state.names.push(...parts)
		input.value = ''
		return true
	}
	const refocus = () => {
		render()
		root.querySelector<HTMLInputElement>('.chips input')?.focus()
	}
	input.addEventListener('keydown', (event) => {
		if (event.key === 'Enter' || event.key === ',') {
			event.preventDefault()
			if (commit()) refocus()
		} else if (event.key === 'Backspace' && !input.value && state.names.length) {
			state.names.pop()
			refocus()
		}
	})
	input.addEventListener('paste', (event) => {
		const text = event.clipboardData?.getData('text') ?? ''
		if (!/[,\n]/.test(text)) return
		event.preventDefault()
		input.value += text
		commit()
		refocus()
	})
	input.addEventListener('blur', (event) => {
		if (commit() && !(event.relatedTarget instanceof HTMLElement)) render()
	})
	const chips = state.names.map((name, index) =>
		h(
			'span',
			{ class: 'chip' },
			name,
			h(
				'button',
				{
					type: 'button',
					'aria-label': `Remove ${name}`,
					click: (event: Event) => {
						event.stopPropagation()
						state.names.splice(index, 1)
						render()
					},
				},
				icon('x', 12),
			),
		),
	)
	return h(
		'div',
		{ class: 'field chips', click: () => input.focus() },
		...chips,
		input,
		suggestions,
	)
}

function currentDevice() {
	return state.micId
		? state.devices.find((d) => d.id === state.micId)
		: state.devices.find((d) => d.isDefault)
}

function micField() {
	const device = currentDevice()
	const meta = state.micId ? (TRANSPORT[device?.transport ?? ''] ?? '') : 'Default'
	const field = h(
		'button',
		{
			type: 'button',
			class: 'field',
			'aria-haspopup': 'listbox',
			'aria-expanded': String(state.menuOpen),
			click: () => {
				state.menuOpen = !state.menuOpen
				render()
			},
		},
		icon('mic'),
		h('span', { class: 'grow' }, device?.name ?? 'No microphone'),
		h('span', { class: 'meta' }, meta),
		icon('chevronDown'),
	)
	if (!state.menuOpen) return field
	const fallback = state.devices.find((d) => d.isDefault)
	const items = [
		{ id: null as string | null, name: fallback?.name ?? 'System default', meta: 'Default' },
		...state.devices
			.filter((d) => !d.isDefault)
			.map((d) => ({
				id: d.id as string | null,
				name: d.name,
				meta: TRANSPORT[d.transport] ?? '',
			})),
	]
	const menu = h(
		'div',
		{ class: 'menu', role: 'listbox' },
		...items.map((item) =>
			h(
				'div',
				{
					class: 'item',
					role: 'option',
					'aria-selected': String(item.id === state.micId),
					click: () => selectMic(item.id),
				},
				h('span', { class: 'ck' }, item.id === state.micId ? icon('check') : null),
				h('span', { class: 'grow' }, item.name),
				h('span', { class: 'meta' }, item.meta),
			),
		),
	)
	return h('div', {}, field, menu)
}

function selectMic(id: string | null) {
	state.menuOpen = false
	state.micId = id
	render()
	void startMonitor()
}

function languageName(locale: string) {
	try {
		return new Intl.DisplayNames(['en'], { type: 'language' }).of(locale) ?? locale
	} catch {
		return locale
	}
}

function modelCard() {
	const model = state.model
	if (!model || model.state === 'installed') return null
	if (model.state === 'downloading') {
		const percent = Math.round(model.progress * 100)
		return h(
			'div',
			{ class: 'card' },
			h(
				'div',
				{ class: 'row' },
				h('span', { class: 'title' }, 'Speech model'),
				h('span', { class: 'pct' }, `${percent}%`),
			),
			h('div', { class: 'progress', style: `--p: ${percent}%` }, h('i')),
			h(
				'span',
				{ class: 'sub' },
				`Downloading ${languageName(model.locale)}. One-time download, then transcription runs fully on this Mac.`,
			),
		)
	}
	return h(
		'div',
		{ class: 'card' },
		h(
			'div',
			{ class: 'row' },
			h('span', { class: 'title' }, 'Speech model'),
			button(
				'Retry',
				() => {
					state.model = null
					render()
					void api.prepare()
				},
				{ variant: 'sm' },
			),
		),
		h(
			'p',
			{ class: 'hint bad' },
			'Could not download the speech model. Connect to the internet and try again.',
		),
	)
}

function meterRow(source: AudioSource) {
	return h(
		'div',
		{ class: 'meter-row' },
		h(
			'div',
			{ class: 'top' },
			h(
				'span',
				{ class: 'name' },
				source === 'mic' ? 'Microphone' : 'System Audio',
				h('span', {}, source === 'mic' ? ' · You' : ' · Them'),
			),
			h('span', { class: 'state', id: `state-${source}`, role: 'status' }),
		),
		h('div', { class: 'meter', id: `meter-${source}`, 'aria-hidden': 'true' }, h('i')),
	)
}

function renderReady() {
	const device = currentDevice()
	const blocked =
		!state.signedIn ||
		state.starting ||
		state.model?.state === 'downloading' ||
		state.model?.state === 'failed'
	return [
		header('Call Transcript'),
		state.startError
			? h('div', { class: 'banner', role: 'alert' }, icon('alert', 14), state.startError)
			: null,
		h('div', { class: 'section' }, h('span', { class: 'label' }, 'Save to'), saveToField()),
		h('div', { class: 'section' }, h('span', { class: 'label' }, 'Between'), chipField()),
		h('div', { class: 'section' }, h('span', { class: 'label' }, 'Microphone'), micField()),
		device?.transport === 'bluetooth'
			? h(
					'p',
					{ class: 'hint warn' },
					icon('bluetooth', 14),
					'Bluetooth headsets lower audio quality. If the transcript is poor, pick the built-in microphone.',
				)
			: null,
		modelCard(),
		h(
			'div',
			{ class: 'section' },
			h('span', { class: 'label' }, 'Sound check'),
			h('div', { class: 'meters' }, meterRow('mic'), meterRow('system')),
		),
		h('p', { class: 'hint', id: 'hint-check' }),
		h(
			'p',
			{ class: 'hint' },
			icon('headphones', 14),
			'Use headphones so your mic does not pick up the other side.',
		),
		button(state.starting ? 'Starting…' : 'Record', () => void record(), {
			variant: 'primary lg block',
			iconName: state.starting ? 'spinner' : 'video',
			disabled: blocked,
		}),
		!state.signedIn ? h('p', { class: 'caption' }, 'Connect Docs to record.') : null,
	]
}

function updateMeters() {
	const now = Date.now()
	let silent = false
	for (const source of SOURCES) {
		const meter = document.getElementById(`meter-${source}`)
		const status = document.getElementById(`state-${source}`)
		if (!meter || !status) continue
		const level = levels[source]
		const off = now - (level.last || monitorStartedAt) > NO_SIGNAL_MS
		silent ||= off
		meter.classList.toggle('flat', off)
		meter.style.setProperty('--lv', `${Math.round(level.value * 100)}%`)
		const heard = source === 'mic' ? 'Hearing you' : 'Hearing the call'
		const missing = source === 'mic' ? 'Not hearing your mic' : 'Not hearing the call'
		const text = off ? missing : level.last ? heard : 'Waiting for sound'
		if (status.textContent !== text) status.textContent = text
		status.className = `state${off ? ' off' : level.last ? ' on' : ''}`
	}
	const hint = document.getElementById('hint-check')
	if (hint && hint.dataset.silent !== String(silent)) {
		hint.dataset.silent = String(silent)
		hint.replaceChildren(
			icon('mic', 14),
			silent
				? 'Check the microphone above. Play something, or start the call first.'
				: 'Say something to check your mic. Play any audio to check the call sound.',
		)
	}
}

type RowOptions = {
	selected?: boolean
	dim?: boolean
	pill?: boolean
	chevron?: 'open' | 'closed'
	onSelect?: () => void
	onToggle?: () => void
}

function treeRow(depth: number, iconName: IconName, label: string, options: RowOptions) {
	return h(
		'div',
		{
			class: `trow${options.selected ? ' sel' : ''}${options.dim ? ' dim' : ''}`,
			style: `--d: ${depth}`,
			role: 'treeitem',
			'aria-selected': String(!!options.selected),
			click: () => options.onSelect?.(),
		},
		h(
			'button',
			{
				type: 'button',
				class: `chev${options.chevron === 'open' ? ' open' : ''}${options.chevron ? '' : ' none'}`,
				tabindex: '-1',
				'aria-label': 'Expand',
				click: (event: Event) => {
					event.stopPropagation()
					options.onToggle?.()
				},
			},
			icon('chevronRight', 12),
		),
		h('span', { class: 'ico' }, icon(iconName)),
		h('span', { class: 'grow' }, label),
		options.pill ? h('span', { class: 'pill' }, 'New') : null,
		options.selected ? h('span', { class: 'ck' }, icon('check')) : null,
	)
}

function sameParent(target: SaveTarget, parentId: string | null, meetings: boolean) {
	return meetings ? !!target.meetings : !target.meetings && target.parentId === parentId
}

function treeRows() {
	const rows: Node[] = []
	const draft = state.draft

	const extras = (parentId: string | null, meetings: boolean, depth: number) => {
		if (draft.newDocumentTitle && sameParent(draft, parentId, meetings))
			rows.push(treeRow(depth, 'file', draft.newDocumentTitle, { selected: true, pill: true }))
		if (state.inline && sameParent(state.inline.parent, parentId, meetings))
			rows.push(inlineRow(depth))
	}

	const level = (parentId: string | null, depth: number, path: string[]) => {
		for (const node of state.children.get(parentId) ?? []) {
			const open = state.expanded.has(node.id)
			const isFolder = node.kind === 'folder'
			rows.push(
				treeRow(depth, isFolder ? 'folder' : 'file', node.title, {
					selected: isFolder && !draft.newDocumentTitle && sameParent(draft, node.id, false),
					dim: !isFolder,
					chevron: open ? 'open' : 'closed',
					onSelect: isFolder
						? () => {
								state.draft = {
									parentId: node.id,
									parentTitle: [...path, node.title].join(' / '),
								}
								render()
							}
						: undefined,
					onToggle: () => void toggleNode(node.id),
				}),
			)
			if (!open) continue
			if (isFolder) extras(node.id, false, depth + 1)
			level(node.id, depth + 1, [...path, node.title])
		}
	}

	if (!state.meetingsExists) {
		rows.push(
			treeRow(0, 'folder', MEETINGS_TITLE, {
				selected: !draft.newDocumentTitle && !!draft.meetings,
				pill: true,
				onSelect: () => {
					state.draft = MEETINGS_TARGET
					render()
				},
			}),
		)
		extras(null, true, 1)
	}
	extras(null, false, 0)
	level(null, 0, [])
	if (!(state.children.get(null) ?? []).length)
		rows.push(
			h(
				'div',
				{ class: 'tree-empty' },
				'Nothing else in Docs yet. Use New folder or New document below.',
			),
		)
	return rows
}

function inlineRow(depth: number) {
	const inline = state.inline!
	const initial = inline.kind === 'folder' ? 'Untitled folder' : 'Untitled'
	const input = h('input', {
		class: `edit${inline.error ? ' invalid' : ''}`,
		value: initial,
		disabled: inline.pending,
		'aria-label': inline.kind === 'folder' ? 'Folder name' : 'Document title',
	}) as HTMLInputElement
	input.addEventListener('keydown', (event) => {
		if (event.key === 'Enter') void confirmInline(input.value.trim())
		if (event.key === 'Escape') {
			event.stopPropagation()
			state.inline = null
			render()
		}
	})
	input.addEventListener('blur', () => {
		if (!inline.pending && input.value.trim() === initial && state.inline === inline) {
			state.inline = null
			render()
		}
	})
	requestAnimationFrame(() => {
		if (inline.pending || !input.isConnected) return
		input.focus()
		input.select()
	})
	return h(
		'div',
		{},
		h(
			'div',
			{ class: 'trow', style: `--d: ${depth}` },
			h('span', { class: 'chev none' }),
			h('span', { class: 'ico' }, icon(inline.kind === 'folder' ? 'folder' : 'file')),
			input,
			inline.pending ? icon('spinner', 14, 'spin') : h('span', { class: 'kbd' }, '↵'),
		),
		inline.error
			? h('div', { class: 'tree-note' }, `Could not create the ${inline.kind}. Try again.`)
			: null,
	)
}

function startInline(kind: 'folder' | 'document') {
	const draft = state.draft
	const parent: SaveTarget = {
		parentId: draft.parentId,
		parentTitle: draft.parentTitle,
		meetings: draft.meetings,
	}
	if (parent.parentId && !parent.meetings) state.expanded.add(parent.parentId)
	state.inline = { kind, parent, pending: false, error: false }
	render()
}

async function confirmInline(title: string) {
	const inline = state.inline
	if (!inline || !title || inline.pending) return
	if (inline.kind === 'document') {
		state.inline = null
		state.draft = { ...inline.parent, newDocumentTitle: title }
		render()
		return
	}
	inline.pending = true
	inline.error = false
	render()
	try {
		const folder = await api.createFolder(inline.parent, title)
		if (inline.parent.meetings) {
			await loadRoot()
			if (folder.parentId) {
				state.expanded.add(folder.parentId)
				await loadChildren(folder.parentId)
			}
		} else {
			const siblings = state.children.get(folder.parentId) ?? []
			state.children.set(folder.parentId, [...siblings, folder])
		}
		const parentPath = inline.parent.meetings ? MEETINGS_TITLE : inline.parent.parentTitle
		state.inline = null
		state.draft = {
			parentId: folder.id,
			parentTitle: folder.parentId ? `${parentPath} / ${folder.title}` : folder.title,
		}
	} catch {
		inline.pending = false
		inline.error = true
	}
	render()
}

async function toggleNode(id: string) {
	if (state.expanded.has(id)) state.expanded.delete(id)
	else {
		state.expanded.add(id)
		if (!state.children.has(id)) await loadChildren(id).catch(() => undefined)
	}
	render()
}

async function loadChildren(parentId: string | null) {
	state.children.set(parentId, await api.listFolder(parentId))
}

async function loadRoot() {
	await loadChildren(null)
	const meetings = (state.children.get(null) ?? []).find(
		(node) => node.kind === 'folder' && node.title.trim() === MEETINGS_TITLE,
	)
	state.meetingsExists = !!meetings
	const resolve = (target: SaveTarget): SaveTarget =>
		target.meetings && meetings
			? { ...target, parentId: meetings.id, parentTitle: MEETINGS_TITLE, meetings: undefined }
			: target
	state.target = resolve(state.target)
	state.draft = resolve(state.draft)
}

async function loadTree() {
	state.tree = 'loading'
	render()
	try {
		await loadRoot()
		state.tree = 'ready'
	} catch (error) {
		if (String(error).includes('not_signed_in')) {
			state.signedIn = false
			state.docs = 'expired'
		}
		state.tree = 'error'
	}
	render()
}

function stateBox(iconNode: Node, title: string, text: string, action: Node) {
	return h(
		'div',
		{ class: 'state-box' },
		h('div', { class: 'tile' }, iconNode),
		h('b', {}, title),
		h('p', {}, text),
		action,
	)
}

function docsStateBox() {
	switch (state.docs) {
		case 'connecting':
			return stateBox(
				icon('spinner', 16, 'spin'),
				'Waiting for Docs…',
				'Allow access in the window that just opened. Docs may say this app runs on your computer. That is expected.',
				h(
					'button',
					{
						type: 'button',
						class: 'link',
						click: () => {
							state.docs = 'sign-in'
							render()
						},
					},
					'Cancel',
				),
			)
		case 'expired':
			return stateBox(
				icon('file'),
				'Reconnect UNTK Docs',
				'Your Docs connection ended. Reconnect to keep saving calls.',
				button('Reconnect', () => void connect(), { variant: 'primary' }),
			)
		case 'denied':
			return stateBox(
				icon('alert'),
				'Access was not allowed',
				'Call Transcript cannot save calls without it.',
				button('Try again', () => void connect(), { variant: 'primary' }),
			)
		default:
			return stateBox(
				icon('file'),
				'Connect UNTK Docs',
				'Call Transcript saves each call as a document in Docs. Allow access once to continue.',
				button('Connect Docs', () => void connect(), { variant: 'primary' }),
			)
	}
}

function locationSummary() {
	const draft = state.draft
	if (state.tree === 'loading') return h('p', { class: 'summary' }, 'Loading your Docs…')
	if (state.inline?.pending) return h('p', { class: 'summary' }, 'Creating…')
	if (draft.newDocumentTitle)
		return h('p', { class: 'summary' }, 'Saves into ', h('b', {}, draft.newDocumentTitle))
	return h('p', { class: 'summary' }, 'Saves as a new document in ', h('b', {}, draft.parentTitle))
}

function renderLocation() {
	const back = () => {
		state.view = 'ready'
		state.inline = null
		render()
	}
	const head = [
		header('Save location', back),
		h(
			'p',
			{ class: 'p-sub' },
			'Pick a folder to create a new document in it, or pick a document to write into.',
		),
	]
	if (!state.signedIn) return [...head, docsStateBox()]
	let body: Node
	if (state.tree === 'loading')
		body = h(
			'div',
			{ class: 'tree' },
			...Array.from({ length: 6 }, () =>
				h('div', { class: 'trow' }, h('div', { class: 'skel grow' })),
			),
		)
	else if (state.tree === 'error')
		body = h(
			'div',
			{ class: 'tree' },
			stateBox(
				icon('alert'),
				'Could not load your Docs',
				'Check your connection and try again.',
				button('Retry', () => void loadTree()),
			),
		)
	else body = h('div', { class: 'tree', role: 'tree' }, ...treeRows())

	const busy = state.tree !== 'ready' || !!state.inline?.pending
	return [
		...head,
		body,
		locationSummary(),
		h(
			'div',
			{ class: 'p-foot' },
			h(
				'div',
				{ class: 'tools' },
				button('New folder', () => startInline('folder'), {
					variant: 'ghost sm',
					iconName: 'folderPlus',
					disabled: busy,
				}),
				button('New document', () => startInline('document'), {
					variant: 'ghost sm',
					iconName: 'filePlus',
					disabled: busy,
				}),
			),
			button(
				'Done',
				() => {
					state.target = state.draft
					void api.rememberTarget(state.target)
					back()
				},
				{ variant: 'primary', disabled: busy },
			),
		),
	]
}

function openLocation() {
	state.draft = state.target
	state.view = 'location'
	render()
	if (state.signedIn && state.tree !== 'ready') void loadTree()
}

async function connect() {
	state.view = 'location'
	state.docs = 'connecting'
	render()
	const result = await api.signIn()
	if (result === 'ok') {
		state.signedIn = true
		state.docs = 'ok'
		await loadTree()
		return
	}
	state.docs = result === 'denied' ? 'denied' : 'sign-in'
	render()
}

async function startMonitor() {
	monitorStartedAt = Date.now()
	for (const source of SOURCES) levels[source] = { value: 0, last: 0 }
	updateMeters()
	await api.monitor(state.micId).catch(() => undefined)
}

async function record() {
	state.starting = true
	state.startError = ''
	render()
	try {
		await api.record({ between: [...state.names], micDeviceId: state.micId, target: state.target })
	} catch (error) {
		const code = Object.keys(START_ERRORS).find((key) => String(error).includes(`${key}:`))
		state.startError = code ? START_ERRORS[code] : START_ERROR_DEFAULT
		state.starting = false
		render()
		void startMonitor()
	}
}

let readyEntered = false

async function enterReady() {
	clearTimeout(advanceTimer)
	state.view = 'ready'
	render()
	if (readyEntered) return
	readyEntered = true
	state.devices = await api.devices().catch(() => [])
	render()
	void startMonitor()
	void api.prepare()
	if (!state.signedIn) return
	try {
		await loadRoot()
		state.tree = 'ready'
	} catch {
		state.tree = 'error'
	}
	render()
}

api.onLevel((source, rms) => {
	const db = 20 * Math.log10(Math.max(rms, 1e-6))
	const fill = Math.min(1, Math.max(0, (db + 60) / 54))
	const level = levels[source]
	level.value = Math.max(fill, level.value * 0.85)
	if (rms >= SIGNAL_RMS) level.last = Date.now()
	updateMeters()
})

api.onModel((model) => {
	if (model.state === 'failed' && model.code === 'transcriber_unavailable') {
		state.view = 'unsupported'
		render()
		return
	}
	const before = state.model?.state
	state.model = model
	const card = root.querySelector('.card')
	if (before === 'downloading' && model.state === 'downloading' && card) {
		const percent = Math.round(model.progress * 100)
		card.querySelector('.pct')!.textContent = `${percent}%`
		card.querySelector<HTMLElement>('.progress')!.style.setProperty('--p', `${percent}%`)
		return
	}
	if (state.view === 'ready') render()
})

api.onIssue(() => updateMeters())

document.addEventListener('keydown', (event) => {
	if (event.key !== 'Escape') return
	if (state.menuOpen) {
		state.menuOpen = false
		render()
	} else void api.close()
})
window.addEventListener('focus', () => void pollPermissions())
setInterval(() => void pollPermissions(), POLL_MS)
setInterval(updateMeters, 1000)

new ResizeObserver(() => void api.resize(Math.ceil(root.scrollHeight))).observe(root)

async function start() {
	render()
	const init = await api.init()
	state.signedIn = init.signedIn
	state.docs = init.signedIn ? 'ok' : 'sign-in'
	state.names = init.me ? [init.me] : []
	state.recentNames = init.recentNames
	if (init.target) state.target = init.target
	state.permissions = await api.permissions()
	if (allowed()) await enterReady()
	else {
		state.view = 'permissions'
		render()
	}
}

void start()

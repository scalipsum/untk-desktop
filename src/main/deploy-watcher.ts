import { session } from 'electron'
import { APPS, appForUrl, type AppId, type UntkApp } from './apps'
import { notifier } from './notifier'
import { PARTITION, type Shell } from './shell'

const INTERVAL_MS = Number(process.env.UNTK_DEPLOY_WATCH_INTERVAL_MS) || 60_000
const FOCUS_THROTTLE_MS = 15_000
const REF_RE = /<(?:script|link)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"']+)["']/gi
const ASSET_RE = /^\/assets\/[^/]+\.(?:js|css)$/

type WatchState = { baseline?: string; checking: boolean }

export function startDeployWatcher(shell: Shell) {
	const ses = session.fromPartition(PARTITION)
	const states = new Map<AppId, WatchState>(APPS.map((a) => [a.id, { checking: false }]))
	let fakeDeploy = process.env.UNTK_FAKE_DEPLOY
	let lastCheck = 0

	const fingerprint = async (app: UntkApp) => {
		try {
			const res = await ses.fetch(new URL('/', app.origin).toString(), { cache: 'no-store' })
			if (!res.ok) return undefined
			const html = await res.text()
			const refs = new Set<string>()
			for (const match of html.matchAll(REF_RE)) {
				const { pathname } = new URL(match[1], app.origin)
				if (ASSET_RE.test(pathname)) refs.add(pathname)
			}
			return refs.size ? [...refs].sort().join('|') : undefined
		} catch {
			return undefined
		}
	}

	const refreshBaseline = async (app: UntkApp) => {
		const state = states.get(app.id)!
		state.baseline = undefined
		notifier.dismiss(app.id)
		state.baseline = await fingerprint(app)
	}

	const check = async (app: UntkApp) => {
		const state = states.get(app.id)!
		if (!state.baseline || state.checking) return
		state.checking = true
		const baseline = state.baseline
		let current = await fingerprint(app)
		state.checking = false
		if (current && fakeDeploy === app.id) {
			current += '|fake'
			fakeDeploy = undefined
		}
		if (!current || current === baseline || state.baseline !== baseline) return
		notifier.show({
			key: app.id,
			title: `${app.name} has a new update`,
			actionLabel: 'Update',
			onAction: () => {
				state.baseline = undefined
				shell.reload(app.id)
			},
		})
	}

	const checkAll = () => {
		lastCheck = Date.now()
		for (const app of APPS) void check(app)
	}

	for (const app of APPS) {
		const view = shell.views.get(app.id)
		view?.webContents.on('did-finish-load', () => {
			if (appForUrl(view.webContents.getURL())?.id === app.id) void refreshBaseline(app)
		})
	}

	const timer = setInterval(checkAll, INTERVAL_MS)
	shell.window.on('focus', () => {
		if (Date.now() - lastCheck >= FOCUS_THROTTLE_MS) checkAll()
	})
	shell.window.on('closed', () => clearInterval(timer))
}

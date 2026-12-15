import { BaseWindow, WebContentsView, nativeTheme, session, shell as electronShell } from 'electron'
import { APPS, START_APP, appById, appForUrl, type AppId } from './apps'
import { handleDownloads } from './downloads'
import { loadWindowState, saveWindowState } from './window-state'

export const PARTITION = 'persist:untk'
export const TITLEBAR_HEIGHT = process.platform === 'darwin' ? 38 : 0

export const shellBackground = () => (nativeTheme.shouldUseDarkColors ? '#202020' : '#f9f8f7')
const BACKGROUND_LOAD_DELAY_MS = 1500
const SAVE_STATE_DELAY_MS = 500
const IDENTITY_PROVIDER_HOSTS = [
	'accounts.google.com',
	'login.microsoftonline.com',
	'github.com',
	'appleid.apple.com',
]

export type Shell = {
	window: BaseWindow
	views: Map<AppId, WebContentsView>
	active: () => AppId
	activeView: () => WebContentsView
	show: (id: AppId, url?: string) => void
	reload: (id: AppId) => void
	title: () => string
	onResize: (listener: () => void) => void
	onTitle: (listener: (title: string) => void) => void
}

export function createShell(): Shell {
	const saved = loadWindowState()
	const startApp = saved.lastApp ?? START_APP

	const window = new BaseWindow({
		width: saved.bounds?.width ?? 1360,
		height: saved.bounds?.height ?? 860,
		x: saved.bounds?.x,
		y: saved.bounds?.y,
		minWidth: 360,
		minHeight: 500,
		title: 'UNTK Labs',
		backgroundColor: shellBackground(),
		...(TITLEBAR_HEIGHT
			? { titleBarStyle: 'hidden' as const, trafficLightPosition: { x: 14, y: 12 } }
			: { titleBarStyle: 'default' as const }),
		show: false,
	})
	const ses = session.fromPartition(PARTITION)
	ses.setUserAgent(
		`${ses.getUserAgent()} UNTKDesktop/${process.env.npm_package_version ?? ''}`.trim(),
	)
	handleDownloads(ses)

	const views = new Map<AppId, WebContentsView>()
	const loaded = new Set<AppId>()
	const resizeListeners: Array<() => void> = []
	const titleListeners: Array<(title: string) => void> = []
	let active: AppId = startApp

	let saveTimer: ReturnType<typeof setTimeout> | undefined
	const persist = () => {
		if (window.isDestroyed()) return
		saveWindowState({
			bounds: window.getNormalBounds(),
			maximized: window.isMaximized(),
			lastApp: active,
		})
	}
	const schedulePersist = () => {
		clearTimeout(saveTimer)
		saveTimer = setTimeout(persist, SAVE_STATE_DELAY_MS)
	}

	const currentTitle = () => views.get(active)?.webContents.getTitle() || appById(active).name

	const syncTitle = () => {
		if (window.isDestroyed()) return
		const title = currentTitle()
		window.setTitle(title)
		for (const listener of titleListeners) listener(title)
	}

	const layout = () => {
		const { width, height } = window.getContentBounds()
		const bounds = {
			x: 0,
			y: TITLEBAR_HEIGHT,
			width,
			height: Math.max(0, height - TITLEBAR_HEIGHT),
		}
		for (const view of views.values()) view.setBounds(bounds)
		for (const listener of resizeListeners) listener()
	}

	const load = (id: AppId, url?: string) => {
		const view = views.get(id)
		if (!view) return
		loaded.add(id)
		void view.webContents.loadURL(url ?? appById(id).origin)
	}

	const show = (id: AppId, url?: string) => {
		const view = views.get(id)
		if (!view) return
		if (!loaded.has(id)) load(id, url)
		else if (url && appForUrl(url)?.id === id && url !== view.webContents.getURL())
			void view.webContents.loadURL(url)
		for (const [otherId, other] of views) other.setVisible(otherId === id)
		const changed = active !== id
		active = id
		view.webContents.focus()
		syncTitle()
		if (changed) schedulePersist()
	}

	const completeSignIn = (signedInIn: AppId) => {
		for (const [id, view] of views) {
			if (id === signedInIn || !isPeopleLogin(view.webContents.getURL())) continue
			void view.webContents.loadURL(appById(id).origin)
		}
	}

	for (const app of APPS) {
		const view = new WebContentsView({
			webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true },
		})
		view.setVisible(false)
		window.contentView.addChildView(view)
		views.set(app.id, view)
		const contents = view.webContents

		contents.on('will-navigate', (event, url) => {
			const current = contents.getURL()
			const target = appForUrl(url)
			if (target) {
				if (target.id === app.id || isPeopleAuth(url)) return
				if (app.id !== 'people' && isPeopleUrl(current)) return
				event.preventDefault()
				show(target.id, isRootUrl(url) ? undefined : url)
				return
			}
			if (isIdentityProvider(current) || isIdentityProvider(url)) return
			event.preventDefault()
			if (isExternalScheme(url)) void electronShell.openExternal(url)
		})

		let lastUrl = ''
		const onNavigated = (url: string) => {
			if (isPeopleLogin(lastUrl) && !isPeopleLogin(url) && !isIdentityProvider(url))
				completeSignIn(app.id)
			lastUrl = url
		}
		contents.on('did-navigate', (_event, url) => onNavigated(url))
		contents.on('did-navigate-in-page', (_event, url, isMainFrame) => {
			if (isMainFrame) onNavigated(url)
		})

		contents.on('page-title-updated', () => {
			if (active === app.id) syncTitle()
		})

		contents.setWindowOpenHandler(({ url }) => {
			const target = appForUrl(url)
			if (target) show(target.id, url)
			else if (isExternalScheme(url)) void electronShell.openExternal(url)
			return { action: 'deny' }
		})
	}

	const onTheme = () => window.setBackgroundColor(shellBackground())
	nativeTheme.on('updated', onTheme)
	window.on('closed', () => nativeTheme.off('updated', onTheme))
	window.on('resize', layout)
	window.on('resize', schedulePersist)
	window.on('move', schedulePersist)
	window.on('close', () => {
		clearTimeout(saveTimer)
		persist()
	})
	layout()

	show(startApp)
	const preloadOrder = [
		...APPS.filter((a) => a.id === 'people' && a.id !== startApp),
		...APPS.filter((a) => a.id !== 'people' && a.id !== startApp),
	]
	views.get(startApp)!.webContents.once('did-finish-load', () => {
		if (saved.maximized) window.maximize()
		window.show()
		preloadOrder.forEach((app, index) => {
			setTimeout(
				() => {
					if (!loaded.has(app.id) && !window.isDestroyed()) load(app.id)
				},
				BACKGROUND_LOAD_DELAY_MS * (index + 1),
			)
		})
	})

	return {
		window,
		views,
		active: () => active,
		activeView: () => views.get(active)!,
		show,
		reload: (id) => views.get(id)?.webContents.reload(),
		title: currentTitle,
		onResize: (listener) => resizeListeners.push(listener),
		onTitle: (listener) => titleListeners.push(listener),
	}
}

const PEOPLE_AUTH_PATHS = new Set(['/authorize', '/login', '/logout', '/signup'])

function parse(url: string) {
	try {
		return new URL(url)
	} catch {
		return undefined
	}
}

function isPeopleUrl(url: string) {
	return appForUrl(url)?.id === 'people'
}

function isPeopleAuth(url: string) {
	const parsed = parse(url)
	if (!parsed || !isPeopleUrl(url)) return false
	return PEOPLE_AUTH_PATHS.has(parsed.pathname) || parsed.pathname.startsWith('/auth/')
}

function isPeopleLogin(url: string) {
	return isPeopleUrl(url) && parse(url)?.pathname === '/login'
}

function isIdentityProvider(url: string) {
	const host = parse(url)?.hostname
	return !!host && IDENTITY_PROVIDER_HOSTS.includes(host)
}

function isExternalScheme(url: string) {
	return /^(https?|mailto|tel):/i.test(url)
}

function isRootUrl(url: string) {
	const parsed = parse(url)
	if (!parsed) return false
	return (parsed.pathname === '/' || parsed.pathname === '') && !parsed.search && !parsed.hash
}

import { BaseWindow, WebContentsView, session, shell as electronShell } from 'electron'
import { APPS, START_APP, appById, appForUrl, type AppId } from './apps'

export const PARTITION = 'persist:untk'
const BACKGROUND_LOAD_DELAY_MS = 1500

export type Shell = {
	window: BaseWindow
	views: Map<AppId, WebContentsView>
	active: () => AppId
	show: (id: AppId, url?: string) => void
	reload: (id: AppId) => void
	onResize: (listener: () => void) => void
}

export function createShell(): Shell {
	const window = new BaseWindow({
		width: 1360,
		height: 860,
		minWidth: 360,
		minHeight: 500,
		title: 'UNTK',
		backgroundColor: '#1c1c1c',
		titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
		show: false,
	})

	const ses = session.fromPartition(PARTITION)
	ses.setUserAgent(
		`${ses.getUserAgent()} UNTKDesktop/${process.env.npm_package_version ?? ''}`.trim(),
	)

	const views = new Map<AppId, WebContentsView>()
	const loaded = new Set<AppId>()
	const resizeListeners: Array<() => void> = []
	let active: AppId = START_APP

	const layout = () => {
		const { width, height } = window.getContentBounds()
		for (const view of views.values()) view.setBounds({ x: 0, y: 0, width, height })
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
		active = id
		view.webContents.focus()
	}

	for (const app of APPS) {
		const view = new WebContentsView({
			webPreferences: { partition: PARTITION, sandbox: true, contextIsolation: true },
		})
		view.setVisible(false)
		window.contentView.addChildView(view)
		views.set(app.id, view)

		view.webContents.on('will-navigate', (event, url) => {
			const target = appForUrl(url)
			if (target && target.id !== app.id && !isAuthHop(url)) {
				event.preventDefault()
				show(target.id, isRootUrl(url) ? undefined : url)
			}
		})

		view.webContents.setWindowOpenHandler(({ url }) => {
			const target = appForUrl(url)
			if (target) show(target.id, url)
			else if (/^(https?|mailto|tel):/.test(url)) void electronShell.openExternal(url)
			return { action: 'deny' }
		})
	}

	window.on('resize', layout)
	layout()

	show(START_APP)
	const startView = views.get(START_APP)!
	startView.webContents.once('did-finish-load', () => {
		window.show()
		APPS.filter((a) => a.id !== START_APP).forEach((app, index) => {
			setTimeout(
				() => {
					if (!loaded.has(app.id)) load(app.id)
				},
				BACKGROUND_LOAD_DELAY_MS * (index + 1),
			)
		})
	})

	return {
		window,
		views,
		active: () => active,
		show,
		reload: (id) => views.get(id)?.webContents.reload(),
		onResize: (listener) => resizeListeners.push(listener),
	}
}

function isRootUrl(url: string) {
	try {
		const { pathname, search, hash } = new URL(url)
		return (pathname === '/' || pathname === '') && !search && !hash
	} catch {
		return false
	}
}

function isAuthHop(url: string) {
	try {
		const { pathname } = new URL(url)
		return pathname === '/authorize' || pathname === '/auth/callback' || pathname === '/login'
	} catch {
		return false
	}
}

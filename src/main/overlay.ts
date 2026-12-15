import { join } from 'node:path'
import { ipcMain, WebContentsView, type IpcMainEvent } from 'electron'
import { setNotifier, type Notice } from './notifier'
import { rendererUrl } from './renderer'
import type { Shell } from './shell'

const WIDTH = 380
const ROW_HEIGHT = 72
const PADDING = 16
const HIDDEN = { x: 0, y: 0, width: 0, height: 0 }

export function createOverlay(shell: Shell) {
	const view = new WebContentsView({
		webPreferences: {
			preload: join(__dirname, '../preload/overlay.cjs'),
			sandbox: true,
			contextIsolation: true,
		},
	})
	view.setBackgroundColor('#00000000')
	view.setVisible(false)
	view.setBounds(HIDDEN)
	shell.window.contentView.addChildView(view)

	const notices = new Map<string, Notice>()
	const timers = new Map<string, ReturnType<typeof setTimeout>>()

	const layout = () => {
		if (!notices.size) {
			view.setVisible(false)
			view.setBounds(HIDDEN)
			return
		}
		const bounds = shell.window.getContentBounds()
		const width = Math.min(WIDTH, bounds.width)
		const height = Math.min(notices.size * ROW_HEIGHT + PADDING, bounds.height)
		shell.window.contentView.addChildView(view)
		view.setBounds({ x: bounds.width - width, y: bounds.height - height, width, height })
		view.setVisible(true)
	}

	const send = () =>
		view.webContents.send(
			'notices',
			[...notices.values()].map(({ key, title, tone, actionLabel }) => ({
				key,
				title,
				tone: tone ?? 'info',
				actionLabel: actionLabel ?? null,
			})),
		)

	const sync = () => {
		if (!view.webContents.isLoading()) send()
		layout()
	}

	const dismiss = (key: string) => {
		clearTimeout(timers.get(key))
		timers.delete(key)
		if (notices.delete(key)) sync()
	}

	const onAct = (event: IpcMainEvent, key: string) => {
		if (event.sender !== view.webContents) return
		const notice = notices.get(key)
		dismiss(key)
		notice?.onAction?.()
	}

	const onDismiss = (event: IpcMainEvent, key: string) => {
		if (event.sender === view.webContents) dismiss(key)
	}

	ipcMain.on('notice:act', onAct)
	ipcMain.on('notice:dismiss', onDismiss)
	view.webContents.on('did-finish-load', () => {
		send()
		layout()
	})
	shell.onResize(layout)
	shell.window.on('closed', () => {
		ipcMain.off('notice:act', onAct)
		ipcMain.off('notice:dismiss', onDismiss)
	})

	setNotifier({
		show: (notice) => {
			clearTimeout(timers.get(notice.key))
			timers.delete(notice.key)
			notices.delete(notice.key)
			notices.set(notice.key, notice)
			if (notice.timeoutMs)
				timers.set(
					notice.key,
					setTimeout(() => dismiss(notice.key), notice.timeoutMs),
				)
			sync()
		},
		dismiss,
	})

	void view.webContents.loadURL(rendererUrl('overlay'))
}

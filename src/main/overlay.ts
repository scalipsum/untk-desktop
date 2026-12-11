import { join } from 'node:path'
import { ipcMain, WebContentsView, type IpcMainEvent } from 'electron'
import { setNotifier, type Notice } from './notifier'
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

	const sync = () => {
		if (!view.webContents.isLoading()) {
			view.webContents.send(
				'notices',
				[...notices.values()].map(({ key, title, actionLabel }) => ({ key, title, actionLabel })),
			)
		}
		layout()
	}

	const dismiss = (key: string) => {
		if (notices.delete(key)) sync()
	}

	const onAct = (event: IpcMainEvent, key: string) => {
		if (event.sender !== view.webContents) return
		const notice = notices.get(key)
		dismiss(key)
		notice?.onAction()
	}

	const onDismiss = (event: IpcMainEvent, key: string) => {
		if (event.sender === view.webContents) dismiss(key)
	}

	ipcMain.on('notice:act', onAct)
	ipcMain.on('notice:dismiss', onDismiss)
	view.webContents.on('did-finish-load', sync)
	shell.onResize(layout)
	shell.window.on('closed', () => {
		ipcMain.off('notice:act', onAct)
		ipcMain.off('notice:dismiss', onDismiss)
	})

	setNotifier({
		show: (notice) => {
			notices.delete(notice.key)
			notices.set(notice.key, notice)
			sync()
		},
		dismiss,
	})

	if (process.env.ELECTRON_RENDERER_URL)
		void view.webContents.loadURL(`${process.env.ELECTRON_RENDERER_URL}/index.html`)
	else void view.webContents.loadFile(join(__dirname, '../renderer/index.html'))
}

import { ipcMain, WebContentsView, type IpcMainEvent } from 'electron'
import { join } from 'node:path'
import type { TitlebarState } from '../shared/transcript'
import { rendererUrl } from './renderer'
import { TITLEBAR_HEIGHT, type Shell } from './shell'
import type { Transcript } from './transcript'

export function createTitlebar(shell: Shell, transcript: Transcript | undefined) {
	if (!TITLEBAR_HEIGHT) return
	const view = new WebContentsView({
		webPreferences: {
			preload: join(__dirname, '../preload/titlebar.cjs'),
			sandbox: true,
			contextIsolation: true,
		},
	})
	view.setBackgroundColor('#161616')
	shell.window.contentView.addChildView(view)
	const contents = view.webContents

	const layout = () => {
		const { width } = shell.window.getContentBounds()
		view.setBounds({ x: 0, y: 0, width, height: TITLEBAR_HEIGHT })
	}

	const state = (): TitlebarState => ({
		title: shell.title(),
		fullscreen: shell.window.isFullScreen(),
		transcript: transcript?.phase() ?? null,
	})

	const sync = () => {
		if (!contents.isDestroyed() && !contents.isLoading()) contents.send('titlebar:state', state())
	}

	const onToggle = (event: IpcMainEvent) => {
		if (event.sender !== contents) return
		transcript?.toggle()
		if (!shell.window.isDestroyed()) shell.activeView().webContents.focus()
	}

	ipcMain.on('titlebar:transcript', onToggle)
	const unsubscribe = transcript?.onPhase(sync)
	contents.on('did-finish-load', sync)
	contents.on('will-navigate', (event) => event.preventDefault())
	contents.setWindowOpenHandler(() => ({ action: 'deny' }))
	shell.onTitle(sync)
	shell.onResize(layout)
	shell.window.on('enter-full-screen', sync)
	shell.window.on('leave-full-screen', sync)
	shell.window.on('closed', () => {
		ipcMain.off('titlebar:transcript', onToggle)
		unsubscribe?.()
	})
	layout()

	void contents.loadURL(rendererUrl('titlebar'))
}

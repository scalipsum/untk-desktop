import { ipcMain, nativeTheme, WebContentsView, type IpcMainEvent } from 'electron'
import { join } from 'node:path'
import type { TitlebarState } from '../shared/transcript'
import { rendererUrl } from './renderer'
import { TITLEBAR_HEIGHT, shellBackground, type Shell } from './shell'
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
	view.setBackgroundColor(shellBackground())
	shell.window.contentView.addChildView(view)
	const contents = view.webContents

	const layout = () => {
		const { width } = shell.window.getContentBounds()
		view.setBounds({ x: 0, y: 0, width, height: TITLEBAR_HEIGHT })
	}

	const state = (): TitlebarState => ({
		title: shell.title(),
		fullscreen: shell.window.isFullScreen(),
		focused: shell.window.isFocused(),
		transcript: transcript?.status() ?? null,
	})

	const send = () => contents.send('titlebar:state', state())
	const sync = () => {
		if (!contents.isDestroyed() && !contents.isLoading()) send()
	}

	const onToggle = (event: IpcMainEvent) => {
		if (event.sender !== contents) return
		const opening = transcript?.status().setupOpen === false
		transcript?.toggle()
		if (!opening && !shell.window.isDestroyed()) shell.activeView().webContents.focus()
	}

	ipcMain.on('titlebar:transcript', onToggle)
	const unsubscribe = transcript?.onChange(sync)
	const onTheme = () => view.setBackgroundColor(shellBackground())
	nativeTheme.on('updated', onTheme)
	contents.on('did-finish-load', send)
	contents.on('will-navigate', (event) => event.preventDefault())
	contents.setWindowOpenHandler(() => ({ action: 'deny' }))
	shell.onTitle(sync)
	shell.onResize(layout)
	shell.window.on('enter-full-screen', sync)
	shell.window.on('leave-full-screen', sync)
	shell.window.on('focus', sync)
	shell.window.on('blur', sync)
	shell.window.on('closed', () => {
		ipcMain.off('titlebar:transcript', onToggle)
		unsubscribe?.()
		nativeTheme.off('updated', onTheme)
	})
	layout()

	void contents.loadURL(rendererUrl('titlebar'))
}

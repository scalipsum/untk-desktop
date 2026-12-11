import { app, BaseWindow } from 'electron'
import { installMenu } from './menu'
import { createShell, type Shell } from './shell'
import { startSelfUpdate } from './self-update'

let shell: Shell | undefined

if (!app.requestSingleInstanceLock()) {
	app.quit()
} else {
	app.on('second-instance', () => {
		if (!shell) return
		if (shell.window.isMinimized()) shell.window.restore()
		shell.window.focus()
	})

	app.whenReady().then(() => {
		installMenu(() => shell)
		shell = createShell()
		startSelfUpdate()
		app.on('activate', () => {
			if (BaseWindow.getAllWindows().length === 0) shell = createShell()
			else shell?.window.show()
		})
	})

	app.on('window-all-closed', () => {
		if (process.platform !== 'darwin') app.quit()
	})
}

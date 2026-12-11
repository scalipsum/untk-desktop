import { app, BaseWindow } from 'electron'
import { startDeployWatcher } from './deploy-watcher'
import { createOverlay } from './overlay'
import { createShell, type Shell } from './shell'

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
		shell = createShell()
		createOverlay(shell)
		startDeployWatcher(shell)
		app.on('activate', () => {
			if (BaseWindow.getAllWindows().length === 0) shell = createShell()
			else shell?.window.show()
		})
	})

	app.on('window-all-closed', () => {
		if (process.platform !== 'darwin') app.quit()
	})
}

import { app, BaseWindow } from 'electron'
import { startDeployWatcher } from './deploy-watcher'
import { installMenu } from './menu'
import { createOverlay } from './overlay'
import { createShell, type Shell } from './shell'
import { startSelfUpdate } from './self-update'

let shell: Shell | undefined

function openShell() {
	shell = createShell()
	createOverlay(shell)
	startDeployWatcher(shell)
	return shell
}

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
		openShell()
		startSelfUpdate()
		app.on('activate', () => {
			if (BaseWindow.getAllWindows().length === 0) openShell()
			else shell?.window.show()
		})
	})

	app.on('window-all-closed', () => {
		if (process.platform !== 'darwin') app.quit()
	})
}

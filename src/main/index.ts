import { app, BaseWindow } from 'electron'
import { startDeployWatcher } from './deploy-watcher'
import { initLog } from './log'
import { installMenu } from './menu'
import { createOverlay } from './overlay'
import { createShell, type Shell } from './shell'
import { startSelfUpdate } from './self-update'
import { createTitlebar } from './titlebar'
import { createTranscript, type Transcript } from './transcript'

let shell: Shell | undefined
let transcript: Transcript | undefined

function openShell() {
	shell = createShell()
	createTitlebar(shell, transcript)
	createOverlay(shell)
	startDeployWatcher(shell)
	return shell
}

function ensureShell() {
	return shell && !shell.window.isDestroyed() ? shell : openShell()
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
		initLog(app.getPath('userData'))
		if (process.platform === 'darwin')
			transcript = createTranscript({ getShell: () => shell, ensureShell })
		installMenu(() => shell, transcript)
		openShell()
		void transcript?.retryPending()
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

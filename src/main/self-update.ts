import { app } from 'electron'
import { autoUpdater } from 'electron-updater'
import { notifier } from './notifier'

const CHECK_INTERVAL_MS = 30 * 60 * 1000

function check() {
	autoUpdater.checkForUpdates().catch((error) => console.error('[self-update] check failed', error))
}

export function startSelfUpdate() {
	if (!app.isPackaged) return

	autoUpdater.autoDownload = true
	autoUpdater.on('error', (error) => console.error('[self-update] error', error))
	autoUpdater.on('update-downloaded', () => {
		notifier.show({
			key: 'shell',
			title: 'UNTK Desktop update ready',
			actionLabel: 'Restart',
			onAction: () => autoUpdater.quitAndInstall(),
		})
	})

	check()
	setInterval(check, CHECK_INTERVAL_MS).unref()
}

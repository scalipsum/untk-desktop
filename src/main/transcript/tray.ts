import { Menu, Tray, nativeImage } from 'electron'
import { readFileSync } from 'node:fs'
import icon from '../../../resources/trayTemplate.png?asset'
import icon2x from '../../../resources/trayTemplate@2x.png?asset'
import { formatElapsed } from '../../shared/elapsed'

export type RecordingTray = { saving: () => void; destroy: () => void }

export function showRecordingTray(options: {
	startedAt: number
	onStop: () => void
	onOpen: () => void
}): RecordingTray {
	const image = nativeImage.createEmpty()
	image.addRepresentation({ scaleFactor: 1, buffer: readFileSync(icon) })
	image.addRepresentation({ scaleFactor: 2, buffer: readFileSync(icon2x) })
	image.setTemplateImage(true)

	const tray = new Tray(image)
	tray.setToolTip('UNTK Labs is transcribing a call')
	const menu = (saving: boolean) =>
		Menu.buildFromTemplate([
			{
				label: saving ? 'Saving Transcript…' : 'Stop Transcribing',
				enabled: !saving,
				click: options.onStop,
			},
			{ type: 'separator' },
			{ label: 'Open UNTK Labs', click: options.onOpen },
		])
	tray.setContextMenu(menu(false))
	const tick = () =>
		tray.setTitle(formatElapsed(Date.now() - options.startedAt), { fontType: 'monospacedDigit' })
	tick()
	const timer = setInterval(tick, 1000)

	return {
		saving: () => {
			clearInterval(timer)
			tray.setTitle('Saving…')
			tray.setContextMenu(menu(true))
		},
		destroy: () => {
			clearInterval(timer)
			tray.destroy()
		},
	}
}

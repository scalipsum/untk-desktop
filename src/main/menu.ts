import { Menu, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { APPS } from './apps'
import type { Shell } from './shell'
import type { Transcript } from './transcript'

const ZOOM_STEP = 0.5

export function installMenu(getShell: () => Shell | undefined, transcript?: Transcript) {
	const onActive = (fn: (contents: WebContents) => void) => () => {
		const shell = getShell()
		if (shell && !shell.window.isDestroyed()) fn(shell.activeView().webContents)
	}
	const isMac = process.platform === 'darwin'

	const template: MenuItemConstructorOptions[] = [
		...(isMac ? [{ role: 'appMenu' } as MenuItemConstructorOptions] : []),
		transcript
			? {
					label: 'File',
					submenu: [
						{
							label: 'Call Transcript',
							accelerator: 'CmdOrCtrl+Shift+R',
							click: () => transcript.toggle(),
						},
						{ type: 'separator' },
						{ role: 'close' },
					],
				}
			: { role: 'fileMenu' },
		{ role: 'editMenu' },
		{
			label: 'View',
			submenu: [
				{
					label: 'Reload',
					accelerator: 'CmdOrCtrl+R',
					click: onActive((c) => c.reload()),
				},
				{
					label: 'Force Reload',
					accelerator: transcript ? 'Alt+CmdOrCtrl+R' : 'Shift+CmdOrCtrl+R',
					click: onActive((c) => c.reloadIgnoringCache()),
				},
				{
					label: 'Toggle Developer Tools',
					accelerator: isMac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I',
					click: onActive((c) => c.toggleDevTools()),
				},
				{ type: 'separator' },
				{
					label: 'Actual Size',
					accelerator: 'CmdOrCtrl+0',
					click: onActive((c) => c.setZoomLevel(0)),
				},
				{
					label: 'Zoom In',
					accelerator: 'CmdOrCtrl+Plus',
					click: onActive((c) => c.setZoomLevel(c.getZoomLevel() + ZOOM_STEP)),
				},
				{
					label: 'Zoom In',
					accelerator: 'CmdOrCtrl+=',
					visible: false,
					acceleratorWorksWhenHidden: true,
					click: onActive((c) => c.setZoomLevel(c.getZoomLevel() + ZOOM_STEP)),
				},
				{
					label: 'Zoom Out',
					accelerator: 'CmdOrCtrl+-',
					click: onActive((c) => c.setZoomLevel(c.getZoomLevel() - ZOOM_STEP)),
				},
				{ type: 'separator' },
				{ role: 'togglefullscreen' },
			],
		},
		{
			label: 'Go',
			submenu: [
				{
					label: 'Back',
					accelerator: 'CmdOrCtrl+[',
					click: onActive((c) => c.navigationHistory.canGoBack() && c.navigationHistory.goBack()),
				},
				{
					label: 'Forward',
					accelerator: 'CmdOrCtrl+]',
					click: onActive(
						(c) => c.navigationHistory.canGoForward() && c.navigationHistory.goForward(),
					),
				},
				{ type: 'separator' },
				...APPS.map((untkApp, index): MenuItemConstructorOptions => ({
					label: untkApp.name,
					accelerator: `CmdOrCtrl+${index + 1}`,
					click: () => {
						const shell = getShell()
						if (shell && !shell.window.isDestroyed()) shell.show(untkApp.id)
					},
				})),
			],
		},
		{ role: 'windowMenu' },
	]

	Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('untk', {
	onNotices: (listener: (notices: unknown) => void) =>
		ipcRenderer.on('notices', (_event, notices) => listener(notices)),
	act: (key: string) => ipcRenderer.send('notice:act', key),
	dismiss: (key: string) => ipcRenderer.send('notice:dismiss', key),
})

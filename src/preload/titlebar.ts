import { contextBridge, ipcRenderer } from 'electron'
import type { TitlebarState } from '../shared/transcript'

contextBridge.exposeInMainWorld('untk', {
	onState: (listener: (state: TitlebarState) => void) => {
		ipcRenderer.on('titlebar:state', (_event, state: TitlebarState) => listener(state))
	},
	toggleTranscript: () => ipcRenderer.send('titlebar:transcript'),
})

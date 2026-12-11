import { app, type Session } from 'electron'
import { join } from 'node:path'

const registered = new WeakSet<Session>()

export function handleDownloads(ses: Session) {
	if (registered.has(ses)) return
	registered.add(ses)
	ses.on('will-download', (_event, item) => {
		const name = item.getFilename() || 'download'
		item.setSaveDialogOptions({ defaultPath: join(app.getPath('downloads'), name) })
	})
}

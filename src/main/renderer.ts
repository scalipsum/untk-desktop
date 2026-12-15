import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export type RendererPage = 'overlay' | 'titlebar' | 'transcript'

export function rendererUrl(page: RendererPage) {
	const devServer = process.env.ELECTRON_RENDERER_URL
	if (devServer) return `${devServer}/${page}/index.html`
	return pathToFileURL(join(__dirname, '../renderer', page, 'index.html')).toString()
}

import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'

export default defineConfig({
	main: {
		plugins: [externalizeDepsPlugin()],
	},
	preload: {
		plugins: [externalizeDepsPlugin()],
		build: {
			rollupOptions: {
				input: { overlay: resolve(__dirname, 'src/preload/overlay.ts') },
				output: { format: 'cjs', entryFileNames: '[name].cjs' },
			},
		},
	},
	renderer: {
		root: 'src/overlay',
		build: {
			rollupOptions: { input: { overlay: resolve(__dirname, 'src/overlay/index.html') } },
		},
	},
})

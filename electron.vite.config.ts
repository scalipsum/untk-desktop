import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin, loadEnv } from 'electron-vite'

export default defineConfig(({ mode }) => {
	const env = loadEnv(mode, __dirname, ['CLAUDE_API_KEY', 'CLAUDE_WORKSPACE_ID'])

	return {
		main: {
			plugins: [externalizeDepsPlugin()],
			define: {
				__CLAUDE_API_KEY__: JSON.stringify(env.CLAUDE_API_KEY ?? ''),
				__CLAUDE_WORKSPACE_ID__: JSON.stringify(env.CLAUDE_WORKSPACE_ID ?? ''),
			},
		},
		preload: {
			plugins: [externalizeDepsPlugin()],
			build: {
				rollupOptions: {
					input: {
						overlay: resolve(__dirname, 'src/preload/overlay.ts'),
						titlebar: resolve(__dirname, 'src/preload/titlebar.ts'),
						transcript: resolve(__dirname, 'src/preload/transcript.ts'),
					},
					output: { format: 'cjs', entryFileNames: '[name].cjs' },
				},
			},
		},
		renderer: {
			root: 'src',
			build: {
				rollupOptions: {
					input: {
						overlay: resolve(__dirname, 'src/overlay/index.html'),
						titlebar: resolve(__dirname, 'src/titlebar/index.html'),
						transcript: resolve(__dirname, 'src/transcript/index.html'),
					},
				},
			},
		},
	}
})

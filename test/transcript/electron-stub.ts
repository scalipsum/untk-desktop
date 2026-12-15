export const paths = { root: '', userData: '' }
export const appHandlers = new Map<string, (...args: any[]) => void>()

export const electronStub = {
	app: {
		isPackaged: true,
		getAppPath: () => paths.root,
		getPath: () => paths.userData,
		on: (name: string, handler: (...args: any[]) => void) => appHandlers.set(name, handler),
		quit: () => undefined,
	},
	powerMonitor: { on: () => undefined },
	shell: { openExternal: async () => undefined },
}

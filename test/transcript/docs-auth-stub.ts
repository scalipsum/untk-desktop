export const auth = { signedIn: true }

export class DocsAuthError extends Error {
	constructor(
		message: string,
		readonly code: string,
	) {
		super(message)
	}
}

export const docsAuthStub = {
	DocsAuthError,
	mcpUrl: () => 'https://docs.example.test/mcp',
	getAccessToken: async () => 'token',
	isSignedIn: async () => auth.signedIn,
	signIn: async () => {
		auth.signedIn = true
	},
}

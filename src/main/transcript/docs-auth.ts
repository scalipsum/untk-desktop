import { BrowserWindow, app, safeStorage } from 'electron'
import { log } from '../log'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { appById } from '../apps'
import { PARTITION } from '../shell'

const CLIENT_NAME = 'UNTK Labs'
const REDIRECT_HOST = '127.0.0.1'
const REDIRECT_PATH = '/callback'
const REGISTERED_REDIRECT = `http://${REDIRECT_HOST}${REDIRECT_PATH}`
const SCOPE = 'docs'
const EXPIRY_MARGIN_MS = 60_000
const CONSENT_TIMEOUT_MS = 10 * 60 * 1000
const REQUEST_TIMEOUT_MS = 20_000

type ClientRegistration = { client_id: string }

type Tokens = { accessToken: string; refreshToken?: string; expiresAt: number }

type Stored = { mcpUrl: string; client?: ClientRegistration; tokens?: Tokens }

type ServerMetadata = {
	issuer: string
	authorization_endpoint: string
	token_endpoint: string
	registration_endpoint: string
	revocation_endpoint?: string
}

type TokenResponse = {
	access_token: string
	refresh_token?: string
	expires_in?: number
	token_type?: string
}

export class DocsAuthError extends Error {
	constructor(
		message: string,
		readonly code: 'not_signed_in' | 'cancelled' | 'denied' | 'failed',
	) {
		super(message)
		this.name = 'DocsAuthError'
	}
}

export function mcpUrl(): string {
	const override = process.env.UNTK_DOCS_MCP_URL
	if (override) return override
	return new URL('/mcp', appById('docs').origin).toString()
}

const storeFile = () => join(app.getPath('userData'), 'docs-auth.bin')

let cache: Stored | undefined
let metadata: { mcpUrl: string; value: ServerMetadata } | undefined
let refreshing: Promise<Tokens> | undefined
let consenting: Promise<void> | undefined

function load(): Stored {
	const url = mcpUrl()
	if (cache?.mcpUrl === url) return cache
	cache = { mcpUrl: url }
	try {
		if (existsSync(storeFile()) && safeStorage.isEncryptionAvailable()) {
			const raw = JSON.parse(safeStorage.decryptString(readFileSync(storeFile()))) as Stored
			if (raw.mcpUrl === url) cache = raw
		}
	} catch (error) {
		log.warn('[docs-auth] could not read stored credentials', error)
	}
	return cache
}

function save(next: Stored) {
	cache = next
	if (!safeStorage.isEncryptionAvailable()) {
		log.warn('[docs-auth] safeStorage unavailable, credentials kept in memory only')
		return
	}
	writeFileSync(storeFile(), safeStorage.encryptString(JSON.stringify(next)), { mode: 0o600 })
}

async function getJson<T>(url: string, init?: RequestInit): Promise<{ status: number; body: T }> {
	const response = await fetch(url, {
		...init,
		headers: { accept: 'application/json', ...init?.headers },
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	})
	const text = await response.text()
	let body: unknown = undefined
	try {
		body = text ? JSON.parse(text) : undefined
	} catch {
		body = { error: 'invalid_response', error_description: text.slice(0, 200) }
	}
	return { status: response.status, body: body as T }
}

async function serverMetadata(): Promise<ServerMetadata> {
	const url = mcpUrl()
	if (metadata?.mcpUrl === url) return metadata.value
	const origin = new URL(url).origin
	const resource = await getJson<{ authorization_servers?: string[] }>(
		`${origin}/.well-known/oauth-protected-resource`,
	)
	const issuer = resource.body?.authorization_servers?.[0] ?? origin
	const server = await getJson<ServerMetadata>(
		`${issuer.replace(/\/$/, '')}/.well-known/oauth-authorization-server`,
	)
	if (server.status !== 200 || !server.body?.token_endpoint) {
		throw new DocsAuthError(`Docs authorization metadata unavailable (${server.status})`, 'failed')
	}
	metadata = { mcpUrl: url, value: server.body }
	return server.body
}

async function ensureClient(meta: ServerMetadata): Promise<ClientRegistration> {
	const stored = load()
	if (stored.client) return stored.client
	const { status, body } = await getJson<ClientRegistration & { error?: string }>(
		meta.registration_endpoint,
		{
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				client_name: CLIENT_NAME,
				redirect_uris: [REGISTERED_REDIRECT],
				grant_types: ['authorization_code', 'refresh_token'],
				response_types: ['code'],
				token_endpoint_auth_method: 'none',
				scope: SCOPE,
			}),
		},
	)
	if (status >= 300 || !body?.client_id) {
		throw new DocsAuthError(
			`Docs client registration failed (${status} ${body?.error ?? ''})`,
			'failed',
		)
	}
	const client = { client_id: body.client_id }
	save({ ...load(), client })
	return client
}

function toTokens(body: TokenResponse, previous?: Tokens): Tokens {
	return {
		accessToken: body.access_token,
		refreshToken: body.refresh_token ?? previous?.refreshToken,
		expiresAt: Date.now() + (body.expires_in ?? 3600) * 1000,
	}
}

async function tokenRequest(
	meta: ServerMetadata,
	params: Record<string, string>,
): Promise<{ status: number; body: TokenResponse & { error?: string } }> {
	return getJson(meta.token_endpoint, {
		method: 'POST',
		headers: { 'content-type': 'application/x-www-form-urlencoded' },
		body: new URLSearchParams(params).toString(),
	})
}

const base64url = (buffer: Buffer) => buffer.toString('base64url')

function pkce() {
	const verifier = base64url(randomBytes(48))
	const challenge = base64url(createHash('sha256').update(verifier).digest())
	return { verifier, challenge }
}

function listenLoopback(): Promise<Server> {
	return new Promise((resolve, reject) => {
		const server = createServer()
		server.once('error', reject)
		server.listen(0, REDIRECT_HOST, () => resolve(server))
	})
}

type Callback = { code: string; state: string | null; iss: string | null }

function parseCallback(url: URL, expectedState: string): Callback {
	const error = url.searchParams.get('error')
	if (error === 'access_denied') throw new DocsAuthError('Access to Docs was denied', 'denied')
	if (error) throw new DocsAuthError(`Docs authorization failed (${error})`, 'failed')
	const code = url.searchParams.get('code')
	const state = url.searchParams.get('state')
	if (!code || state !== expectedState) {
		throw new DocsAuthError('Invalid Docs authorization response', 'failed')
	}
	return { code, state, iss: url.searchParams.get('iss') }
}

const CALLBACK_PAGE = `<!doctype html><meta charset="utf-8"><title>UNTK Labs</title><body style="font-family:system-ui;background:#1c1c1c;color:#eee;display:grid;place-items:center;height:100vh;margin:0"><p>UNTK Docs is connected. You can close this window.</p>`

async function runConsent(): Promise<void> {
	const meta = await serverMetadata()
	const client = await ensureClient(meta)
	const { verifier, challenge } = pkce()
	const state = base64url(randomBytes(24))
	const server = await listenLoopback()
	const port = (server.address() as AddressInfo).port
	const redirectUri = `http://${REDIRECT_HOST}:${port}${REDIRECT_PATH}`

	const authorizeUrl = new URL(meta.authorization_endpoint)
	authorizeUrl.search = new URLSearchParams({
		response_type: 'code',
		client_id: client.client_id,
		redirect_uri: redirectUri,
		code_challenge: challenge,
		code_challenge_method: 'S256',
		state,
		scope: SCOPE,
		resource: mcpUrl(),
	}).toString()

	const window = new BrowserWindow({
		width: 520,
		height: 720,
		title: 'Connect UNTK Docs',
		backgroundColor: '#1c1c1c',
		autoHideMenuBar: true,
		webPreferences: { partition: PARTITION, contextIsolation: true, sandbox: true },
	})
	window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

	let callback: Callback
	try {
		callback = await new Promise<Callback>((resolve, reject) => {
			let settled = false
			const finish = (fn: () => void) => {
				if (settled) return
				settled = true
				clearTimeout(timer)
				fn()
			}
			const handle = (raw: string) => {
				let url: URL
				try {
					url = new URL(raw)
				} catch {
					return false
				}
				if (url.hostname !== REDIRECT_HOST || url.pathname !== REDIRECT_PATH) return false
				if (url.port !== String(port)) return false
				finish(() => {
					try {
						resolve(parseCallback(url, state))
					} catch (error) {
						reject(error)
					}
				})
				return true
			}
			const intercept = (event: { preventDefault: () => void }, url: string) => {
				if (handle(url)) event.preventDefault()
			}
			const timer = setTimeout(
				() => finish(() => reject(new DocsAuthError('Docs sign-in timed out', 'cancelled'))),
				CONSENT_TIMEOUT_MS,
			)
			window.webContents.on('will-navigate', intercept)
			window.webContents.on('will-redirect', intercept)
			window.on('closed', () =>
				finish(() => reject(new DocsAuthError('Docs sign-in was cancelled', 'cancelled'))),
			)
			server.on('request', (req, res) => {
				const handled = handle(`http://${REDIRECT_HOST}:${port}${req.url ?? '/'}`)
				res.writeHead(handled ? 200 : 404, { 'content-type': 'text/html; charset=utf-8' })
				res.end(handled ? CALLBACK_PAGE : '')
			})
			void window.loadURL(authorizeUrl.toString())
		})
	} finally {
		server.close()
		if (!window.isDestroyed()) window.close()
	}

	if (callback.iss && callback.iss !== meta.issuer) {
		throw new DocsAuthError('Docs authorization came from an unexpected issuer', 'failed')
	}

	const { status, body } = await tokenRequest(meta, {
		grant_type: 'authorization_code',
		code: callback.code,
		code_verifier: verifier,
		client_id: client.client_id,
		redirect_uri: redirectUri,
	})
	if (status !== 200 || !body?.access_token) {
		if (body?.error === 'invalid_client') save({ mcpUrl: mcpUrl() })
		throw new DocsAuthError(`Docs token exchange failed (${status} ${body?.error ?? ''})`, 'failed')
	}
	save({ ...load(), tokens: toTokens(body) })
}

async function runRefresh(): Promise<Tokens> {
	const stored = load()
	const current = stored.tokens
	if (!current?.refreshToken || !stored.client) {
		throw new DocsAuthError('Not signed in to UNTK Docs', 'not_signed_in')
	}
	const meta = await serverMetadata()
	const { status, body } = await tokenRequest(meta, {
		grant_type: 'refresh_token',
		refresh_token: current.refreshToken,
		client_id: stored.client.client_id,
	})
	if (status === 200 && body?.access_token) {
		const tokens = toTokens(body, current)
		save({ ...load(), tokens })
		return tokens
	}
	if (status === 400 || status === 401) {
		const next: Stored = { ...load(), tokens: undefined }
		if (body?.error === 'invalid_client') delete next.client
		save(next)
		throw new DocsAuthError('UNTK Docs session expired', 'not_signed_in')
	}
	throw new DocsAuthError(`Docs token refresh failed (${status})`, 'failed')
}

function refresh(): Promise<Tokens> {
	if (!refreshing) {
		refreshing = runRefresh().finally(() => {
			refreshing = undefined
		})
	}
	return refreshing
}

export function signIn(): Promise<void> {
	if (!consenting) {
		consenting = runConsent().finally(() => {
			consenting = undefined
		})
	}
	return consenting
}

export async function getAccessToken(options: { rejected?: string } = {}): Promise<string> {
	if (refreshing) return (await refresh()).accessToken
	const tokens = load().tokens
	if (tokens) {
		const stale = options.rejected !== undefined && options.rejected === tokens.accessToken
		if (!stale && tokens.expiresAt - EXPIRY_MARGIN_MS > Date.now()) return tokens.accessToken
		if (tokens.refreshToken) {
			try {
				return (await refresh()).accessToken
			} catch (error) {
				if (!(error instanceof DocsAuthError) || error.code !== 'not_signed_in') throw error
			}
		}
	}
	await signIn()
	const fresh = load().tokens
	if (!fresh) throw new DocsAuthError('Not signed in to UNTK Docs', 'not_signed_in')
	return fresh.accessToken
}

export async function isSignedIn(): Promise<boolean> {
	const tokens = load().tokens
	return Boolean(tokens && (tokens.refreshToken || tokens.expiresAt > Date.now()))
}

export async function signOut(): Promise<void> {
	const stored = load()
	const token = stored.tokens?.refreshToken ?? stored.tokens?.accessToken
	save({ mcpUrl: stored.mcpUrl, client: stored.client })
	if (!token || !stored.client) return
	try {
		const meta = await serverMetadata()
		if (!meta.revocation_endpoint) return
		await fetch(meta.revocation_endpoint, {
			method: 'POST',
			headers: { 'content-type': 'application/x-www-form-urlencoded' },
			body: new URLSearchParams({ token, client_id: stored.client.client_id }).toString(),
			signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
		})
	} catch (error) {
		log.warn('[docs-auth] revoke failed', error)
	}
}

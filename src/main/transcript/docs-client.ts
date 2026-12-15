import { getAccessToken, mcpUrl } from './docs-auth'

export type DocsNodeKind = 'folder' | 'document' | 'file'

export type DocsNode = {
	id: string
	title: string
	kind: DocsNodeKind
	parentId: string | null
	children: DocsNode[]
}

export type CreatedNode = {
	id: string
	title: string
	kind: DocsNodeKind
	path?: string
	url?: string
}

export class DocsClientError extends Error {
	constructor(
		message: string,
		readonly status?: number,
	) {
		super(message)
		this.name = 'DocsClientError'
	}
}

const PROTOCOL_VERSION = '2025-11-25'
const REQUEST_TIMEOUT_MS = 30_000
const MAX_MARKDOWN_CHARS = 180_000
const MEETINGS_FOLDER = 'Meetings'
const DOCUMENT_ICON = '🎙️'

type ToolResult = {
	content?: { type: string; text?: string }[]
	structuredContent?: Record<string, unknown>
	isError?: boolean
}

type RpcResponse = {
	result?: ToolResult
	error?: { code: number; message: string }
}

type FlatNode = { id: string; kind: DocsNodeKind; title: string; parentId: string | null }

let nextId = 1

async function post(body: string, token: string): Promise<Response> {
	return fetch(mcpUrl(), {
		method: 'POST',
		headers: {
			authorization: `Bearer ${token}`,
			'content-type': 'application/json',
			accept: 'application/json',
			'mcp-protocol-version': PROTOCOL_VERSION,
		},
		body,
		signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
	})
}

async function callTool(
	name: string,
	args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
	const body = JSON.stringify({
		jsonrpc: '2.0',
		id: nextId++,
		method: 'tools/call',
		params: { name, arguments: args },
	})
	let token = await getAccessToken()
	let response = await post(body, token)
	if (response.status === 401) {
		token = await getAccessToken({ rejected: token })
		response = await post(body, token)
	}
	if (!response.ok) {
		const retryAfter = response.headers.get('retry-after')
		throw new DocsClientError(
			`Docs ${name} failed with HTTP ${response.status}${retryAfter ? ` (retry after ${retryAfter}s)` : ''}`,
			response.status,
		)
	}
	const rpc = (await response.json()) as RpcResponse
	if (rpc.error) throw new DocsClientError(`Docs ${name} failed: ${rpc.error.message}`)
	const result = rpc.result
	if (!result || result.isError) {
		const text = result?.content
			?.map((c) => c.text)
			.filter(Boolean)
			.join(' ')
		throw new DocsClientError(`Docs ${name} failed: ${text || 'unknown error'}`)
	}
	return result.structuredContent ?? {}
}

export function buildTree(nodes: FlatNode[]): DocsNode[] {
	const byId = new Map<string, DocsNode>()
	for (const node of nodes) byId.set(node.id, { ...node, children: [] })
	const roots: DocsNode[] = []
	for (const node of byId.values()) {
		const parent = node.parentId ? byId.get(node.parentId) : undefined
		if (parent) parent.children.push(node)
		else roots.push(node)
	}
	return roots
}

function toFlat(raw: unknown): FlatNode | undefined {
	if (!raw || typeof raw !== 'object') return undefined
	const n = raw as Record<string, unknown>
	if (typeof n.id !== 'string' || typeof n.title !== 'string') return undefined
	if (n.kind !== 'folder' && n.kind !== 'document' && n.kind !== 'file') return undefined
	return {
		id: n.id,
		title: n.title,
		kind: n.kind,
		parentId: typeof n.parentId === 'string' ? n.parentId : null,
	}
}

function toCreated(raw: Record<string, unknown>, fallbackTitle: string): CreatedNode {
	if (typeof raw.id !== 'string') throw new DocsClientError('Docs returned no id for a new node')
	const kind = raw.kind === 'folder' || raw.kind === 'file' ? raw.kind : 'document'
	return {
		id: raw.id,
		title: typeof raw.title === 'string' ? raw.title : fallbackTitle,
		kind,
		path: typeof raw.path === 'string' ? raw.path : undefined,
		url: typeof raw.url === 'string' ? raw.url : undefined,
	}
}

export async function listTree(parentId?: string, depth?: number): Promise<DocsNode[]> {
	const args: Record<string, unknown> = {}
	if (parentId) args.parent_id = parentId
	if (depth !== undefined) args.depth = depth
	const result = await callTool('list_tree', args)
	const nodes = Array.isArray(result.nodes) ? result.nodes : []
	return buildTree(nodes.map(toFlat).filter((n): n is FlatNode => n !== undefined))
}

export async function createFolder(parentId: string | null, title: string): Promise<CreatedNode> {
	const args: Record<string, unknown> = { title }
	if (parentId) args.parent_id = parentId
	return toCreated(await callTool('create_folder', args), title)
}

export function splitMarkdown(markdown: string, limit = MAX_MARKDOWN_CHARS): string[] {
	const parts: string[] = []
	let rest = markdown
	while (rest.length > limit) {
		let cut = rest.lastIndexOf('\n\n', limit)
		if (cut <= 0) cut = rest.lastIndexOf('\n', limit)
		if (cut <= 0) cut = limit
		parts.push(rest.slice(0, cut))
		rest = rest.slice(cut).replace(/^\n+/, '')
	}
	if (rest.length > 0 || parts.length === 0) parts.push(rest)
	return parts
}

export async function createDocument(
	parentId: string | null,
	title: string,
	markdown?: string,
): Promise<CreatedNode> {
	const [first, ...rest] = markdown === undefined ? [undefined] : splitMarkdown(markdown)
	const args: Record<string, unknown> = { title, icon: DOCUMENT_ICON }
	if (parentId) args.parent_id = parentId
	if (first !== undefined) args.markdown = first
	const created = toCreated(await callTool('create_document', args), title)
	for (const part of rest) {
		await callTool('update_document', { id: created.id, markdown: part, mode: 'append' })
	}
	return created
}

export async function ensureMeetingsFolder(): Promise<{ id: string }> {
	const roots = await listTree(undefined, 1)
	const existing = roots.find(
		(n) => n.kind === 'folder' && n.parentId === null && n.title.trim() === MEETINGS_FOLDER,
	)
	if (existing) return { id: existing.id }
	const created = await createFolder(null, MEETINGS_FOLDER)
	return { id: created.id }
}

import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { docsAuthStub } from './docs-auth-stub'

const MCP = 'https://docs.example.test/mcp'
const tokenCalls: { rejected?: string }[] = []
let currentToken = 'token-1'

mock.module('../../src/main/transcript/docs-auth', () => ({
	...docsAuthStub,
	mcpUrl: () => MCP,
	getAccessToken: async (options: { rejected?: string } = {}) => {
		tokenCalls.push(options)
		if (options.rejected === currentToken) currentToken = `${currentToken}-refreshed`
		return currentToken
	},
}))

const client = await import('../../src/main/transcript/docs-client')

type Call = {
	url: string
	auth: string
	body: { method: string; params: { name: string; arguments: Record<string, unknown> } }
}
let calls: Call[] = []
let responder: (call: Call) => Response
const realFetch = globalThis.fetch

const ok = (structuredContent: Record<string, unknown>) =>
	Response.json({
		jsonrpc: '2.0',
		id: 1,
		result: { content: [{ type: 'text', text: 'ok' }], structuredContent },
	})

beforeEach(() => {
	calls = []
	tokenCalls.length = 0
	currentToken = 'token-1'
	globalThis.fetch = mock(async (url: string | URL | Request, init?: RequestInit) => {
		const headers = init?.headers as Record<string, string>
		const call: Call = {
			url: String(url),
			auth: headers.authorization,
			body: JSON.parse(String(init?.body)),
		}
		calls.push(call)
		return responder(call)
	}) as unknown as typeof fetch
})

afterEach(() => {
	globalThis.fetch = realFetch
})

const tree = {
	root: null,
	nodes: [
		{ id: 'a', kind: 'folder', title: 'Projects', parentId: null, depth: 0 },
		{ id: 'b', kind: 'document', title: 'Plan', parentId: 'a', depth: 1 },
		{ id: 'c', kind: 'folder', title: 'Meetings', parentId: null, depth: 0 },
		{ id: 'd', kind: 'folder', title: 'Meetings', parentId: null, depth: 0 },
	],
	omitted: 0,
}

describe('docs-client', () => {
	test('listTree sends a JSON-RPC tools/call and nests nodes', async () => {
		responder = () => ok(tree)
		const roots = await client.listTree('x', 2)
		expect(calls[0].url).toBe(MCP)
		expect(calls[0].auth).toBe('Bearer token-1')
		expect(calls[0].body.method).toBe('tools/call')
		expect(calls[0].body.params).toEqual({
			name: 'list_tree',
			arguments: { parent_id: 'x', depth: 2 },
		})
		expect(roots.map((n) => n.id)).toEqual(['a', 'c', 'd'])
		expect(roots[0].children).toEqual([
			{ id: 'b', kind: 'document', title: 'Plan', parentId: 'a', children: [] },
		])
	})

	test('ensureMeetingsFolder reuses the first root Meetings folder', async () => {
		responder = () => ok(tree)
		expect(await client.ensureMeetingsFolder()).toEqual({ id: 'c' })
		expect(calls).toHaveLength(1)
		expect(calls[0].body.params.arguments).toEqual({ depth: 1 })
	})

	test('ensureMeetingsFolder creates the folder when missing', async () => {
		responder = (call) =>
			call.body.params.name === 'list_tree'
				? ok({
						root: null,
						nodes: [
							tree.nodes[0],
							{ id: 'm', kind: 'document', title: 'Meetings', parentId: null },
						],
					})
				: ok({ id: 'new', kind: 'folder', title: 'Meetings', path: '/Meetings' })
		expect(await client.ensureMeetingsFolder()).toEqual({ id: 'new' })
		expect(calls[1].body.params).toEqual({
			name: 'create_folder',
			arguments: { title: 'Meetings' },
		})
	})

	test('createDocument passes parent, title and markdown', async () => {
		responder = () =>
			ok({ id: 'doc', kind: 'document', title: 'T', path: '/Meetings/T', url: 'https://x' })
		const created = await client.createDocument('c', 'T', 'hello')
		expect(created).toEqual({
			id: 'doc',
			kind: 'document',
			title: 'T',
			path: '/Meetings/T',
			url: 'https://x',
		})
		expect(calls[0].body.params.arguments).toMatchObject({
			parent_id: 'c',
			title: 'T',
			markdown: 'hello',
		})
	})

	test('createDocument splits very long markdown into appends', async () => {
		responder = (call) =>
			call.body.params.name === 'create_document'
				? ok({ id: 'doc', kind: 'document', title: 'T' })
				: ok({ id: 'doc' })
		const paragraph = 'x'.repeat(1000)
		const markdown = Array.from({ length: 400 }, () => paragraph).join('\n\n')
		await client.createDocument(null, 'T', markdown)
		expect(calls.map((c) => c.body.params.name)).toEqual([
			'create_document',
			'update_document',
			'update_document',
		])
		expect(calls[0].body.params.arguments.parent_id).toBeUndefined()
		const parts = calls.map((c) => String(c.body.params.arguments.markdown))
		expect(parts.every((p) => p.length <= 180_000)).toBe(true)
		expect(parts.join('\n\n')).toBe(markdown)
		expect(calls[1].body.params.arguments).toMatchObject({ id: 'doc', mode: 'append' })
	})

	test('a 401 refreshes once and retries', async () => {
		responder = (call) =>
			call.auth === 'Bearer token-1' ? new Response('', { status: 401 }) : ok(tree)
		await client.listTree()
		expect(calls.map((c) => c.auth)).toEqual(['Bearer token-1', 'Bearer token-1-refreshed'])
		expect(tokenCalls).toEqual([{}, { rejected: 'token-1' }])
	})

	test('a second 401 fails without looping', async () => {
		responder = () => new Response('', { status: 401 })
		await expect(client.createFolder(null, 'X')).rejects.toThrow('HTTP 401')
		expect(calls).toHaveLength(2)
	})

	test('create is never retried after a server error', async () => {
		responder = () => new Response('', { status: 502 })
		await expect(client.createDocument('c', 'T', 'x')).rejects.toThrow('HTTP 502')
		expect(calls).toHaveLength(1)
	})

	test('tool errors surface their message', async () => {
		responder = () =>
			Response.json({
				jsonrpc: '2.0',
				id: 1,
				result: { isError: true, content: [{ type: 'text', text: 'NOT_FOUND: parent' }] },
			})
		await expect(client.createFolder('gone', 'X')).rejects.toThrow('NOT_FOUND: parent')
		expect(calls).toHaveLength(1)
	})

	test('JSON-RPC errors surface their message', async () => {
		responder = () =>
			Response.json({ jsonrpc: '2.0', id: 1, error: { code: -32602, message: 'bad args' } })
		await expect(client.listTree()).rejects.toThrow('bad args')
	})
})

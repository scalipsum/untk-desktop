import { afterEach, describe, expect, mock, test } from 'bun:test'
import {
	TRANSCRIPT_BUDGET_CHARS,
	parseBullets,
	summarize,
	transcriptLines,
	truncateTranscript,
} from '../../src/main/transcript/summary'
import type { Segment } from '../../src/main/transcript/document'

const realFetch = globalThis.fetch
const realKey = process.env.CLAUDE_API_KEY

afterEach(() => {
	globalThis.fetch = realFetch
	if (realKey === undefined) delete process.env.CLAUDE_API_KEY
	else process.env.CLAUDE_API_KEY = realKey
})

const longSegments = (count: number): Segment[] =>
	Array.from({ length: count }, (_, i) => ({
		source: i % 2 === 0 ? 'mic' : 'system',
		start: i * 10,
		end: i * 10 + 5,
		text: `Line number ${i} ${'words '.repeat(30)}`,
	}))

describe('truncateTranscript', () => {
	test('keeps short transcripts whole', () => {
		const lines = ['[00:00:01] You: hi', '[00:00:02] Them: hello']
		expect(truncateTranscript(lines)).toBe(lines.join('\n'))
	})

	test('stays within the budget and samples the whole call', () => {
		const lines = transcriptLines(longSegments(2000))
		const out = truncateTranscript(lines)
		expect(out.length).toBeLessThanOrEqual(TRANSCRIPT_BUDGET_CHARS)
		expect(out).toContain('Line number 0 ')
		expect(out).toContain('Line number 1000 ')
		expect(out).toContain('omitted')
		const kept = out.split('\n').filter((l) => !l.includes('omitted'))
		expect(kept.every((l) => lines.includes(l))).toBe(true)
	})

	test('respects a small budget', () => {
		const lines = transcriptLines(longSegments(50))
		const out = truncateTranscript(lines, 3000)
		expect(out.length).toBeLessThanOrEqual(3000)
	})

	test('caps a single huge turn', () => {
		const lines = transcriptLines([{ source: 'mic', start: 0, end: 1, text: 'x'.repeat(10_000) }])
		expect(lines[0].length).toBeLessThan(2100)
	})
})

describe('parseBullets', () => {
	test('extracts bullets and drops prose', () => {
		expect(parseBullets('Here you go:\n- One\n* Two\n1. Three\n\n- **Action:** Four')).toEqual([
			'One',
			'Two',
			'Three',
			'**Action:** Four',
		])
	})
})

describe('summarize', () => {
	const input = { between: ['Jane'], segments: longSegments(3) }

	test('returns bullets from the API', async () => {
		process.env.CLAUDE_API_KEY = 'test-key'
		let request: { url: string; init: RequestInit } | undefined
		globalThis.fetch = mock(async (url: string | URL | Request, init?: RequestInit) => {
			request = { url: String(url), init: init ?? {} }
			return Response.json({
				stop_reason: 'end_turn',
				content: [
					{ type: 'thinking', thinking: '' },
					{ type: 'text', text: '- Decided X\n- **Action:** Jane does Y' },
				],
			})
		}) as unknown as typeof fetch
		expect(await summarize(input)).toEqual(['Decided X', '**Action:** Jane does Y'])
		if (!request) throw new Error('no request')
		const body = JSON.parse(String(request.init.body))
		expect(body.model).toBe('claude-haiku-5-5')
		expect(body.max_tokens).toBeLessThanOrEqual(4000)
		expect((request.init.headers as Record<string, string>)['x-api-key']).toBe('test-key')
	})

	test('returns an empty list when the API fails', async () => {
		process.env.CLAUDE_API_KEY = 'test-key'
		globalThis.fetch = mock(
			async () => new Response('overloaded', { status: 529 }),
		) as unknown as typeof fetch
		expect(await summarize(input)).toEqual([])
		globalThis.fetch = mock(async () => {
			throw new Error('offline')
		}) as unknown as typeof fetch
		expect(await summarize(input)).toEqual([])
	})

	test('skips the call without a key or transcript', async () => {
		delete process.env.CLAUDE_API_KEY
		const spy = mock(async () => Response.json({}))
		globalThis.fetch = spy as unknown as typeof fetch
		expect(await summarize(input)).toEqual([])
		process.env.CLAUDE_API_KEY = 'test-key'
		expect(await summarize({ between: [], segments: [] })).toEqual([])
		expect(spy).not.toHaveBeenCalled()
	})
})

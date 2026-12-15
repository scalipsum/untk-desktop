import { describe, expect, test } from 'bun:test'
import {
	buildTranscriptMarkdown,
	defaultTitle,
	escapeMarkdown,
	formatDuration,
	formatTimestamp,
	mergeTurns,
	type Segment,
} from '../../src/main/transcript/document'

const startedAt = new Date(2026, 11, 15, 14, 30, 6)

const segments: Segment[] = [
	{ source: 'system', start: 7.2, end: 9, text: 'Hi, happy to be here.' },
	{ source: 'mic', start: 3.1, end: 6, text: 'Hi Jane, thanks for joining.' },
	{ source: 'mic', start: 72.4, end: 75, text: "Let's start" },
	{ source: 'mic', start: 76, end: 78, text: 'with the timeline.' },
	{ source: 'system', start: 80, end: 81, text: '   ' },
]

describe('formatting helpers', () => {
	test('timestamps are hh:mm:ss', () => {
		expect(formatTimestamp(0)).toBe('00:00:00')
		expect(formatTimestamp(3.9)).toBe('00:00:03')
		expect(formatTimestamp(3725)).toBe('01:02:05')
	})

	test('durations', () => {
		expect(formatDuration(20)).toBe('1 min')
		expect(formatDuration(42 * 60)).toBe('42 min')
		expect(formatDuration(65 * 60)).toBe('1 h 05 min')
	})

	test('defaultTitle', () => {
		expect(defaultTitle(startedAt, ['Jane Doe', ' Vlad Bibire '])).toBe(
			'Jane Doe, Vlad Bibire – 2026-12-15 14:30',
		)
		expect(defaultTitle(startedAt, [])).toBe('Call – 2026-12-15 14:30')
	})
})

describe('escapeMarkdown', () => {
	test('neutralises inline markup', () => {
		expect(escapeMarkdown('a *b* _c_ `d` [e](f) ~g~ x|y')).toBe(
			'a \\*b\\* \\_c\\_ \\`d\\` \\[e\\](f) \\~g\\~ x\\|y',
		)
	})

	test('neutralises html and entities', () => {
		expect(escapeMarkdown('<aside data-icon> 1 < 2 &amp;')).toBe(
			'&lt;aside data-icon> 1 < 2 &amp;amp;',
		)
	})

	test('neutralises block starts', () => {
		expect(escapeMarkdown('# heading')).toBe('\\# heading')
		expect(escapeMarkdown('> quote')).toBe('\\> quote')
		expect(escapeMarkdown('- item')).toBe('\\- item')
		expect(escapeMarkdown('1. item')).toBe('1\\. item')
		expect(escapeMarkdown('-5 degrees')).toBe('-5 degrees')
	})
})

describe('mergeTurns', () => {
	test('sorts, drops empty text and merges close turns of one source', () => {
		const turns = mergeTurns(segments)
		expect(turns.map((t) => [t.source, t.text])).toEqual([
			['mic', 'Hi Jane, thanks for joining.'],
			['system', 'Hi, happy to be here.'],
			['mic', "Let's start with the timeline."],
		])
	})

	test('keeps turns apart when the gap is long', () => {
		const turns = mergeTurns([
			{ source: 'mic', start: 0, end: 1, text: 'one' },
			{ source: 'mic', start: 10, end: 11, text: 'two' },
		])
		expect(turns).toHaveLength(2)
	})
})

describe('buildTranscriptMarkdown', () => {
	const markdown = buildTranscriptMarkdown({
		title: 'Jane Doe – 2026-12-15 14:30',
		between: ['Vlad Bibire', 'Jane Doe'],
		startedAt,
		durationSec: 42 * 60,
		summary: ['Agreed on the timeline', '**Action:** Jane sends the *revised* pricing', '  '],
		segments,
	})

	test('follows the template', () => {
		expect(markdown).toBe(
			[
				'**Between:** Vlad Bibire, Jane Doe  ',
				'**Date:** Tuesday 15 December 2026, 14:30  ',
				'**Duration:** 42 min',
				'',
				'## Summary',
				'',
				'- Agreed on the timeline',
				'- **Action:** Jane sends the \\*revised\\* pricing',
				'',
				'## Transcript',
				'',
				'**[00:00:03] You:** Hi Jane, thanks for joining.',
				'',
				'**[00:00:07] Them:** Hi, happy to be here.',
				'',
				"**[00:01:12] You:** Let's start with the timeline.",
				'',
			].join('\n'),
		)
	})

	test('header lines end with two spaces so they do not merge', () => {
		const lines = markdown.split('\n')
		expect(lines[0].endsWith('  ')).toBe(true)
		expect(lines[1].endsWith('  ')).toBe(true)
	})

	test('does not repeat the title', () => {
		expect(markdown).not.toContain('# Jane Doe')
	})

	test('omits the summary when empty and notes an empty transcript', () => {
		const empty = buildTranscriptMarkdown({
			title: 't',
			between: [],
			startedAt: startedAt.toISOString(),
			durationSec: 30,
			summary: [],
			segments: [],
		})
		expect(empty).not.toContain('## Summary')
		expect(empty).toContain('## Transcript\n\n*No speech was transcribed.*')
	})

	test('escapes transcript text', () => {
		const md = buildTranscriptMarkdown({
			title: 't',
			between: ['[@Eve](mention://person/x)'],
			startedAt,
			durationSec: 60,
			summary: [],
			segments: [{ source: 'system', start: 1, end: 2, text: '<details> **bold** [link](x)' }],
		})
		expect(md).toContain('**Between:** \\[@Eve\\](mention://person/x)  ')
		expect(md).toContain('**[00:00:01] Them:** &lt;details> \\*\\*bold\\*\\* \\[link\\](x)')
	})
})

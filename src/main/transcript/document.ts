export type SegmentSource = 'mic' | 'system'

export type Segment = {
	source: SegmentSource
	start: number
	end: number
	text: string
}

export type TranscriptDocumentInput = {
	title: string
	between: string[]
	startedAt: Date | string
	durationSec: number
	summary: string[]
	segments: Segment[]
}

const SPEAKER: Record<SegmentSource, string> = { mic: 'You', system: 'Them' }
const MERGE_GAP_SEC = 3
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = [
	'January',
	'February',
	'March',
	'April',
	'May',
	'June',
	'July',
	'August',
	'September',
	'October',
	'November',
	'December',
]
const ACTION_PREFIX = /^\*\*Action:\*\*\s*/i

const pad = (n: number) => String(n).padStart(2, '0')

const toDate = (value: Date | string) => (value instanceof Date ? value : new Date(value))

const clean = (text: string) => text.replace(/\s+/g, ' ').trim()

export function escapeMarkdown(text: string): string {
	let out = ''
	for (let i = 0; i < text.length; i++) {
		const char = text[i]
		const next = text[i + 1]
		switch (char) {
			case '\\':
			case '`':
			case '[':
			case ']':
			case '*':
			case '_':
			case '~':
			case '|':
				out += `\\${char}`
				break
			case '&':
				out += /^&#?[a-z0-9]+;/i.test(text.slice(i)) ? '&amp;' : char
				break
			case '<':
				out += next !== undefined && /[a-z!/?]/i.test(next) ? '&lt;' : char
				break
			default:
				out += char
		}
	}
	return out
		.replace(/^([#>])/, '\\$1')
		.replace(/^([-+])(?=\s|$)/, '\\$1')
		.replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2')
}

export function formatTimestamp(seconds: number): string {
	const total = Math.max(0, Math.floor(seconds))
	return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}

export function formatDate(value: Date | string): string {
	const d = toDate(value)
	return `${WEEKDAYS[d.getDay()]} ${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

export function formatDuration(durationSec: number): string {
	const minutes = Math.max(1, Math.round(durationSec / 60))
	if (minutes < 60) return `${minutes} min`
	return `${Math.floor(minutes / 60)} h ${pad(minutes % 60)} min`
}

export function defaultTitle(startedAt: Date | string, between: string[]): string {
	const d = toDate(startedAt)
	const names = between.map(clean).filter(Boolean)
	const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
	return `${names.length > 0 ? names.join(', ') : 'Call'} – ${stamp}`
}

export type Turn = { source: SegmentSource; start: number; end: number; text: string }

export function mergeTurns(segments: Segment[]): Turn[] {
	const sorted = segments
		.map((s) => ({ ...s, text: clean(s.text) }))
		.filter((s) => s.text.length > 0)
		.sort((a, b) => a.start - b.start)
	const turns: Turn[] = []
	for (const segment of sorted) {
		const last = turns.at(-1)
		if (last && last.source === segment.source && segment.start - last.end <= MERGE_GAP_SEC) {
			last.text = `${last.text} ${segment.text}`
			last.end = Math.max(last.end, segment.end)
		} else {
			turns.push({ ...segment })
		}
	}
	return turns
}

function summaryLine(bullet: string): string {
	const text = clean(bullet).replace(/^[-*•]\s+/, '')
	const action = ACTION_PREFIX.exec(text)
	if (!action) return `- ${escapeMarkdown(text)}`
	return `- **Action:** ${escapeMarkdown(text.slice(action[0].length))}`
}

export function buildTranscriptMarkdown(input: TranscriptDocumentInput): string {
	const between = input.between.map(clean).filter(Boolean)
	const header = [
		`**Between:** ${between.length > 0 ? between.map(escapeMarkdown).join(', ') : 'Not set'}  `,
		`**Date:** ${formatDate(input.startedAt)}  `,
		`**Duration:** ${formatDuration(input.durationSec)}`,
	].join('\n')

	const blocks = [header]

	const bullets = input.summary.map(clean).filter(Boolean)
	if (bullets.length > 0)
		blocks.push(['## Summary', bullets.map(summaryLine).join('\n')].join('\n\n'))

	const turns = mergeTurns(input.segments)
	const transcript =
		turns.length > 0
			? turns.map(
					(t) =>
						`**[${formatTimestamp(t.start)}] ${SPEAKER[t.source]}:** ${escapeMarkdown(t.text)}`,
				)
			: ['*No speech was transcribed.*']
	blocks.push(['## Transcript', ...transcript].join('\n\n'))

	return `${blocks.join('\n\n')}\n`
}

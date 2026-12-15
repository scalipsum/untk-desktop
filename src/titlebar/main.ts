import { formatElapsed } from '../shared/elapsed'
import { icon } from '../shared/icons'
import type { TitlebarState, TranscriptStatus } from '../shared/transcript'

type TitlebarApi = {
	onState: (listener: (state: TitlebarState) => void) => void
	toggleTranscript: () => void
}

const api = (window as unknown as { untk: TitlebarApi }).untk
const bar = document.getElementById('bar')!
const title = document.getElementById('title')!
const button = document.getElementById('call') as HTMLButtonElement
const tip = document.getElementById('tip')!

const TOOLTIP_DELAY_MS = 400
const BUSY_LABEL = { stopping: 'Finishing…', summarizing: 'Summarizing…', saving: 'Saving…' }

let status: TranscriptStatus | null = null
let ticker: ReturnType<typeof setInterval> | undefined
let tipTimer: ReturnType<typeof setTimeout> | undefined

function span(className: string, ...children: (Node | string)[]) {
	const node = document.createElement('span')
	node.className = className
	node.append(...children)
	return node
}

function tooltipText() {
	if (!status) return ''
	if (status.phase.state === 'recording') return 'Stop Transcribing'
	if (status.phase.state === 'idle') return 'Call Transcript'
	return ''
}

function render() {
	clearInterval(ticker)
	button.hidden = !status
	if (!status) return
	const { phase, setupOpen } = status
	button.className = ''
	button.removeAttribute('aria-busy')
	button.setAttribute('aria-expanded', String(setupOpen))
	button.disabled = false
	if (phase.state === 'recording') {
		button.className = 'rec'
		const time = span('')
		const tick = () => {
			const elapsed = formatElapsed(Date.now() - phase.startedAt)
			time.textContent = elapsed
			const minutes = elapsed.replace(/:\d\d$/, ':00')
			button.setAttribute('aria-label', `Stop Transcribing, recording for ${minutes}`)
		}
		button.replaceChildren(
			span('when-rest', span('rec-dot'), time),
			span('when-hover', icon('stop', 12), 'Stop'),
		)
		tick()
		ticker = setInterval(tick, 1000)
	} else if (phase.state === 'idle') {
		button.className = setupOpen ? 'open' : ''
		button.setAttribute('aria-label', 'Call Transcript')
		button.replaceChildren(icon('video', 16))
	} else if (phase.state === 'saved') {
		button.className = 'done'
		button.setAttribute('aria-label', 'Saved')
		button.replaceChildren(icon('check', 14), span('', 'Saved'))
	} else {
		button.className = 'busy'
		button.setAttribute('aria-busy', 'true')
		button.setAttribute('aria-label', BUSY_LABEL[phase.state])
		button.replaceChildren(icon('spinner', 14, 'spin'), span('', BUSY_LABEL[phase.state]))
	}
	if (!tip.hidden) tip.textContent = tooltipText()
}

button.addEventListener('click', () => {
	tip.hidden = true
	api.toggleTranscript()
})
button.addEventListener('mouseenter', () => {
	clearTimeout(tipTimer)
	tipTimer = setTimeout(() => {
		const text = tooltipText()
		if (!text || status?.setupOpen) return
		tip.textContent = text
		tip.hidden = false
	}, TOOLTIP_DELAY_MS)
})
button.addEventListener('mouseleave', () => {
	clearTimeout(tipTimer)
	tip.hidden = true
})

api.onState((state) => {
	title.textContent = state.title
	bar.classList.toggle('fullscreen', state.fullscreen)
	bar.classList.toggle('inactive', !state.focused)
	if (JSON.stringify(state.transcript) !== JSON.stringify(status)) {
		status = state.transcript
		render()
	}
})

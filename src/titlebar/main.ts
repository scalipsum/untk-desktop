import { formatElapsed } from '../shared/elapsed'
import type { TitlebarState, TranscriptPhase } from '../shared/transcript'

type TitlebarApi = {
	onState: (listener: (state: TitlebarState) => void) => void
	toggleTranscript: () => void
}

const api = (window as unknown as { untk: TitlebarApi }).untk
const bar = document.getElementById('bar')!
const title = document.getElementById('title')!
const button = document.getElementById('transcript') as HTMLButtonElement

const SVG_NS = 'http://www.w3.org/2000/svg'

function cameraIcon() {
	const svg = document.createElementNS(SVG_NS, 'svg')
	svg.setAttribute('viewBox', '0 0 24 24')
	svg.setAttribute('fill', 'none')
	svg.setAttribute('stroke', 'currentColor')
	svg.setAttribute('stroke-width', '2')
	svg.setAttribute('stroke-linecap', 'round')
	svg.setAttribute('stroke-linejoin', 'round')
	svg.setAttribute('aria-hidden', 'true')
	const lens = document.createElementNS(SVG_NS, 'path')
	lens.setAttribute(
		'd',
		'm16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.87a.5.5 0 0 0-.752-.432L16 10.5',
	)
	const body = document.createElementNS(SVG_NS, 'rect')
	body.setAttribute('x', '2')
	body.setAttribute('y', '6')
	body.setAttribute('width', '14')
	body.setAttribute('height', '12')
	body.setAttribute('rx', '2')
	svg.append(lens, body)
	return svg
}

function label(text: string) {
	const span = document.createElement('span')
	span.textContent = text
	return span
}

let phase: TranscriptPhase | null = null
let timer: ReturnType<typeof setInterval> | undefined

function renderButton() {
	clearInterval(timer)
	button.hidden = !phase
	if (!phase) return
	button.dataset.state = phase.state
	button.disabled = phase.state === 'saving'
	if (phase.state === 'recording') {
		const startedAt = phase.startedAt
		const time = label('')
		const tick = () => (time.textContent = formatElapsed(Date.now() - startedAt))
		const dot = document.createElement('span')
		dot.className = 'dot'
		button.replaceChildren(dot, time)
		button.title = 'Stop transcribing'
		tick()
		timer = setInterval(tick, 1000)
	} else if (phase.state === 'saving') {
		button.replaceChildren(cameraIcon(), label('Saving…'))
		button.title = 'Saving the transcript'
	} else {
		button.replaceChildren(cameraIcon(), label('Call Transcript'))
		button.title = 'Transcribe a call'
	}
}

button.addEventListener('click', () => api.toggleTranscript())

api.onState((state) => {
	title.textContent = state.title
	bar.classList.toggle('fullscreen', state.fullscreen)
	const next = state.transcript
	if (JSON.stringify(next) !== JSON.stringify(phase)) {
		phase = next
		renderButton()
	}
})

type NoticeView = {
	key: string
	title: string
	tone: 'info' | 'progress' | 'success' | 'warning' | 'error'
	actionLabel: string | null
}

type OverlayApi = {
	onNotices: (listener: (notices: NoticeView[]) => void) => void
	act: (key: string) => void
	dismiss: (key: string) => void
}

const api = (window as unknown as { untk: OverlayApi }).untk
const root = document.getElementById('root')!

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text = '') {
	const node = document.createElement(tag)
	node.className = className
	node.textContent = text
	return node
}

function render(notices: NoticeView[]) {
	root.replaceChildren(
		...notices.map((notice) => {
			const toast = element('div', 'toast')
			toast.setAttribute('role', notice.tone === 'error' ? 'alert' : 'status')
			const marker = element('span', notice.tone === 'progress' ? 'spinner' : `dot ${notice.tone}`)
			toast.append(marker, element('span', 'title', notice.title))
			if (notice.actionLabel) {
				const action = element('button', 'action', notice.actionLabel)
				action.addEventListener('click', () => api.act(notice.key))
				toast.append(action)
			}
			if (notice.tone !== 'progress') {
				const close = element('button', 'close', '×')
				close.setAttribute('aria-label', 'Dismiss')
				close.addEventListener('click', () => api.dismiss(notice.key))
				toast.append(close)
			}
			return toast
		}),
	)
}

api.onNotices(render)

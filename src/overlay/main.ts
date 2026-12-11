type NoticeView = { key: string; title: string; actionLabel: string }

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
			const action = element('button', 'action', notice.actionLabel)
			const close = element('button', 'close', '×')
			close.setAttribute('aria-label', 'Dismiss')
			action.addEventListener('click', () => api.act(notice.key))
			close.addEventListener('click', () => api.dismiss(notice.key))
			toast.append(element('span', 'dot'), element('span', 'title', notice.title), action, close)
			return toast
		}),
	)
}

api.onNotices(render)

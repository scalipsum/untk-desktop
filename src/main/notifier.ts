export type Notice = {
	key: string
	title: string
	actionLabel: string
	onAction: () => void
}

export type Notifier = {
	show: (notice: Notice) => void
	dismiss: (key: string) => void
}

let impl: Notifier = {
	show: (notice) => console.info('[notifier] show', notice.key, notice.title),
	dismiss: (key) => console.info('[notifier] dismiss', key),
}

export function setNotifier(next: Notifier) {
	impl = next
}

export const notifier: Notifier = {
	show: (notice) => impl.show(notice),
	dismiss: (key) => impl.dismiss(key),
}

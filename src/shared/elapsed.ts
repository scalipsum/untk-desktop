export function formatElapsed(ms: number) {
	const total = Math.max(0, Math.floor(ms / 1000))
	const pad = (n: number) => String(n).padStart(2, '0')
	const hours = Math.floor(total / 3600)
	const rest = `${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
	return hours ? `${hours}:${rest}` : rest
}

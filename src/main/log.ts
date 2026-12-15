import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { format } from 'node:util'

const MAX_BYTES = 1024 * 1024

let file: string | undefined
let rotated: string | undefined

export function initLog(userData: string) {
	const dir = join(userData, 'logs')
	try {
		mkdirSync(dir, { recursive: true })
		file = join(dir, 'main.log')
		rotated = join(dir, 'main.1.log')
	} catch {
		file = undefined
	}
}

function write(level: string, args: unknown[]) {
	if (!file || !rotated) return
	try {
		if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > MAX_BYTES)
			renameSync(file, rotated)
		appendFileSync(file, `${new Date().toISOString()} ${level} ${format(...args)}\n`)
	} catch {
		return
	}
}

export const log = {
	info: (...args: unknown[]) => {
		console.info(...args)
		write('INFO', args)
	},
	warn: (...args: unknown[]) => {
		console.warn(...args)
		write('WARN', args)
	},
	error: (...args: unknown[]) => {
		console.error(...args)
		write('ERROR', args)
	},
}

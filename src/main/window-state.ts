import { app, screen, type Rectangle } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { APPS, type AppId } from './apps'

export type WindowState = {
	bounds?: Rectangle
	maximized?: boolean
	lastApp?: AppId
}

const file = () => join(app.getPath('userData'), 'window-state.json')

export function loadWindowState(): WindowState {
	try {
		const raw = JSON.parse(readFileSync(file(), 'utf8')) as WindowState
		const lastApp = APPS.some((a) => a.id === raw.lastApp) ? raw.lastApp : undefined
		const bounds = raw.bounds && isVisible(raw.bounds) ? raw.bounds : undefined
		return { bounds, maximized: raw.maximized === true, lastApp }
	} catch {
		return {}
	}
}

export function saveWindowState(state: WindowState) {
	try {
		writeFileSync(file(), JSON.stringify(state))
	} catch (error) {
		console.warn('[window-state] save failed', error)
	}
}

function isVisible(bounds: Rectangle) {
	if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)) return false
	return screen.getAllDisplays().some(({ workArea: area }) => {
		const overlapX =
			Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x)
		const overlapY =
			Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y)
		return overlapX >= 100 && overlapY >= 50
	})
}

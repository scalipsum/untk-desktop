import {
	Menu,
	Tray,
	nativeImage,
	type MenuItemConstructorOptions,
	type NativeImage,
} from 'electron'
import { readFileSync } from 'node:fs'
import outline from '../../../resources/callTemplate.png?asset'
import outline2x from '../../../resources/callTemplate@2x.png?asset'
import filled from '../../../resources/callRecordingTemplate.png?asset'
import filled2x from '../../../resources/callRecordingTemplate@2x.png?asset'
import dot from '../../../resources/menuDot.png?asset'
import dot2x from '../../../resources/menuDot@2x.png?asset'
import { formatElapsed } from '../../shared/elapsed'

export type TrayState =
	| { state: 'recording'; startedAt: number; destination: string }
	| { state: 'stopping' }
	| { state: 'summarizing' }
	| { state: 'saving' }
	| { state: 'saved'; openInDocs: () => void }
	| { state: 'none' }

const SAVED_MS = 5_000
const DESTINATION_MAX = 28

function image(one: string, two: string, template: boolean) {
	const result = nativeImage.createEmpty()
	result.addRepresentation({ scaleFactor: 1, buffer: readFileSync(one) })
	result.addRepresentation({ scaleFactor: 2, buffer: readFileSync(two) })
	result.setTemplateImage(template)
	return result
}

const truncate = (text: string) =>
	text.length > DESTINATION_MAX ? `${text.slice(0, DESTINATION_MAX - 1)}…` : text

export function createCallTray(onStop: () => void, onOpen: () => void) {
	let icons: Record<'outline' | 'filled' | 'dot', NativeImage> | undefined
	let tray: Tray | undefined
	let ticker: ReturnType<typeof setInterval> | undefined
	let savedTimer: ReturnType<typeof setTimeout> | undefined
	let current: TrayState['state'] = 'none'

	const open: MenuItemConstructorOptions = { label: 'Open UNTK Labs', click: onOpen }
	const status = (label: string, icon?: NativeImage): MenuItemConstructorOptions => ({
		label,
		enabled: false,
		icon,
	})

	const remove = () => {
		clearInterval(ticker)
		clearTimeout(savedTimer)
		tray?.destroy()
		tray = undefined
		current = 'none'
	}

	const show = (icon: NativeImage, title: string, items: MenuItemConstructorOptions[]) => {
		clearInterval(ticker)
		clearTimeout(savedTimer)
		tray ??= new Tray(icon)
		tray.setImage(icon)
		tray.setToolTip('UNTK Labs Call Transcript')
		tray.setTitle(title, { fontType: 'monospacedDigit' })
		tray.setContextMenu(Menu.buildFromTemplate(items))
	}

	return (next: TrayState) => {
		if (next.state === 'none') {
			if (current !== 'saved') remove()
			return
		}
		icons ??= {
			outline: image(outline, outline2x, true),
			filled: image(filled, filled2x, true),
			dot: image(dot, dot2x, false),
		}
		current = next.state
		switch (next.state) {
			case 'recording': {
				const elapsed = () => formatElapsed(Date.now() - next.startedAt)
				show(icons.filled, elapsed(), [
					status(`Recording to ${truncate(next.destination)}`, icons.dot),
					{ type: 'separator' },
					{ label: 'Stop Transcribing', click: onStop },
					open,
				])
				ticker = setInterval(() => tray?.setTitle(elapsed(), { fontType: 'monospacedDigit' }), 1000)
				break
			}
			case 'stopping':
				show(icons.outline, 'Stopping…', [status('Stopping…'), { type: 'separator' }, open])
				break
			case 'summarizing':
				show(icons.outline, 'Saving…', [status('Summarizing…'), { type: 'separator' }, open])
				break
			case 'saving':
				show(icons.outline, 'Saving…', [status('Saving to Docs…'), { type: 'separator' }, open])
				break
			case 'saved':
				show(icons.outline, 'Saved', [{ label: 'Open in Docs', click: next.openInDocs }, open])
				savedTimer = setTimeout(remove, SAVED_MS)
				break
		}
	}
}

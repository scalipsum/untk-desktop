export type AppId = 'people' | 'tasks' | 'crm' | 'docs' | 'leads'

export type UntkApp = {
	id: AppId
	name: string
	origin: string
}

const env = (key: string, fallback: string) => process.env[key] || fallback

export const APPS: readonly UntkApp[] = [
	{
		id: 'people',
		name: 'UNTK People',
		origin: env('UNTK_PEOPLE_URL', 'https://people.untklabs.com'),
	},
	{ id: 'tasks', name: 'UNTK Tasks', origin: env('UNTK_TASKS_URL', 'https://tasks.untklabs.com') },
	{ id: 'crm', name: 'UNTK CRM', origin: env('UNTK_CRM_URL', 'https://crm.untklabs.com') },
	{ id: 'docs', name: 'UNTK Docs', origin: env('UNTK_DOCS_URL', 'https://docs.untklabs.com') },
	{ id: 'leads', name: 'UNTK Leads', origin: env('UNTK_LEADS_URL', 'https://leads.untklabs.com') },
]

export const START_APP: AppId = 'people'

export function appById(id: AppId): UntkApp {
	const app = APPS.find((a) => a.id === id)
	if (!app) throw new Error(`Unknown app ${id}`)
	return app
}

export function appForUrl(url: string): UntkApp | undefined {
	try {
		const { origin } = new URL(url)
		return APPS.find((a) => new URL(a.origin).origin === origin)
	} catch {
		return undefined
	}
}

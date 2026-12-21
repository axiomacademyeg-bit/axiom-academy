import { loadEnv } from 'vite'
import { writeFileSync } from 'node:fs'

const env = loadEnv('', process.cwd(), 'VITE_')
const api = env.VITE_SUPABASE_URL
const key = env.VITE_SUPABASE_ANON_KEY
if (!api || !key) throw new Error('Supabase public config missing for course sitemap')
const response = await fetch(`${api}/rest/v1/courses?select=slug&status=eq.published&order=slug`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
if (!response.ok) throw new Error(`Could not list published courses for sitemap (${response.status})`)
const rows = await response.json()
if (!Array.isArray(rows)) throw new Error('Unexpected course sitemap response')
const loc = (path, priority) => `<url><loc>https://axiomacademyeg.com${path}</loc><priority>${priority}</priority></url>`
const courseUrls = rows.filter((row) => typeof row.slug === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(row.slug)).map((row) => loc(`/courses/${row.slug}`, '0.7'))
const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[
  loc('/', '1.0'), loc('/courses', '0.8'), ...courseUrls, loc('/privacy', '0.3'), loc('/terms.html', '0.3'),
].join('\n')}\n</urlset>\n`
writeFileSync(process.argv[2] ?? 'dist/sitemap.xml', xml)
console.log(`Course sitemap: ${courseUrls.length} published course(s)`)

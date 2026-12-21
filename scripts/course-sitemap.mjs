import { loadEnv } from 'vite'
import { writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const env = loadEnv('', process.cwd(), 'VITE_')
const api = env.VITE_SUPABASE_URL
const key = env.VITE_SUPABASE_ANON_KEY
if (!api || !key) throw new Error('Supabase public config missing for course sitemap')
const response = await fetch(`${api}/rest/v1/courses?select=slug,title,subtitle,cover_path,price_egp,rating_avg,rating_count,instructor_display_name,featured,published_at,updated_at&status=eq.published&order=published_at.desc`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
if (!response.ok) throw new Error(`Could not list published courses for sitemap (${response.status})`)
const rows = await response.json()
if (!Array.isArray(rows)) throw new Error('Unexpected course sitemap response')
const loc = (path, priority, lastmod) => `<url><loc>https://axiomacademyeg.com${path}</loc>${lastmod ? `<lastmod>${lastmod.slice(0, 10)}</lastmod>` : ''}<priority>${priority}</priority></url>`
const published = rows.filter((row) => typeof row.slug === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(row.slug))
const courseUrls = published.map((row) => loc(`/courses/${row.slug}`, '0.7', row.updated_at))
const categoryResponse = await fetch(`${api}/rest/v1/course_categories?select=slug,name_ar,name_en&order=position`, { headers: { apikey: key, Authorization: `Bearer ${key}` } })
if (!categoryResponse.ok) throw new Error(`Could not list course categories (${categoryResponse.status})`)
const categories = await categoryResponse.json()
const categoryUrls = categories.filter((row) => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(row.slug)).map((row) => loc(`/courses?category=${row.slug}`, '0.6'))
const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[
  loc('/', '1.0'), loc('/courses', '0.8'), ...courseUrls, ...categoryUrls, loc('/privacy', '0.3'), loc('/terms.html', '0.3'),
].join('\n')}\n</urlset>\n`
const sitemapPath = process.argv[2] ?? 'dist/sitemap.xml'
writeFileSync(sitemapPath, xml)
writeFileSync(join(dirname(sitemapPath), 'course-featured.json'), JSON.stringify({
  courses: published.sort((a,b) => Number(b.featured)-Number(a.featured) || Date.parse(b.published_at ?? '')-Date.parse(a.published_at ?? '')).slice(0, 6),
  categories,
}))
console.log(`Course sitemap: ${courseUrls.length} published course(s)`)

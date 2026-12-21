import { loadEnv } from 'vite'
import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

const ORIGIN = 'https://axiomacademyeg.com'
const DEFAULT_OG = `${ORIGIN}/images/og-cover.png`

const env = loadEnv('', process.cwd(), 'VITE_')
const api = env.VITE_SUPABASE_URL
const key = env.VITE_SUPABASE_ANON_KEY
if (!api || !key) throw new Error('Supabase public config missing for course sitemap')

const escHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]))

const escJsonLd = (value) => JSON.stringify(value).replace(/</g, '\\u003c')

const stripExistingSeo = (html) => html
  .replace(/<meta\s+name="robots"[^>]*>\s*/gi, '')
  .replace(/<meta\s+name="description"[^>]*>\s*/gi, '')
  .replace(/<title>[\s\S]*?<\/title>\s*/gi, '')
  .replace(/<link\s+rel="canonical"[^>]*>\s*/gi, '')
  .replace(/<link\s+rel="alternate"\s+hreflang="[^"]*"[^>]*>\s*/gi, '')
  .replace(/<link\s+rel="preload"\s+as="image"\s+href="\/images\/hero\/main\.avif"[^>]*>\s*/gi, '')
  .replace(/<meta\s+property="og:[^"]*"[^>]*>\s*/gi, '')
  .replace(/<meta\s+name="twitter:[^"]*"[^>]*>\s*/gi, '')

const CRITICAL_CSS = `<style>body{margin:0;background:#1c1c1c;color:#f2f2ec;font-family:system-ui,-apple-system,sans-serif}.co-app{min-height:100vh;background:#1c1c1c;color:#f2f2ec}.co-top{height:64px;padding:0 18px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid #333331;background:#171717}.co-brand{font-size:23px;font-weight:700;letter-spacing:.12em;line-height:1;color:#f2f2ec;text-decoration:none}.co-brand span{display:block;color:#c6f432;font-size:8px;letter-spacing:.35em;margin-top:5px}.co-wrap{max-width:1200px;margin:auto;padding:44px 18px 80px}.co-kicker{font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:#c6f432;margin:0}.co-catalog-head h1,.co-detail h1{font-size:42px;line-height:1.04;letter-spacing:-.04em;margin:14px 0 22px}.co-catalog-head>p:last-child,.co-lead{font-size:17px;line-height:1.6;color:#bdbdb5;margin:0}@media(min-width:651px){.co-top{height:74px;padding:0 max(24px,calc((100vw - 1200px)/2))}.co-wrap{padding:64px 24px 120px}.co-catalog-head h1,.co-detail h1{font-size:clamp(42px,6vw,72px)}}</style>`
const FONTS_HREF = 'https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;800&family=Tomorrow:wght@500;700&family=Chakra+Petch:wght@500;600&family=Noto+Kufi+Arabic:wght@400;600;700&display=swap'

const injectHead = (template, tags, bodyHtml = '', preloadTag = '', seedTag = '') => {
  const cleaned = stripExistingSeo(template)
    // Make Google Fonts non-render-blocking on course pages so the heading paints immediately.
    .replace(
      /(<link\s+href="https:\/\/fonts\.googleapis\.com\/css2\?[^"]+"\s+rel="stylesheet"\s*\/?>)/i,
      `<link rel="preload" as="style" href="${FONTS_HREF}" onload="this.onload=null;this.rel='stylesheet'" /><noscript><link href="${FONTS_HREF}" rel="stylesheet" /></noscript>`,
    )
    // Keep fbq queue immediately available while loading fbevents.js after window load so LCP is not delayed.
    .replace(
      "s.parentNode.insertBefore(t,s)}(window, document,'script',\n      'https://connect.facebook.net/en_US/fbevents.js');",
      "window.addEventListener('load',function(){setTimeout(function(){s.parentNode.insertBefore(t,s)},1500)},{once:true})}(window, document,'script',\n      'https://connect.facebook.net/en_US/fbevents.js');",
    )
  const withHead = cleaned.replace('</head>', `${CRITICAL_CSS}\n${preloadTag ? preloadTag + '\n' : ''}${tags}\n  </head>`)
  return bodyHtml ? withHead.replace('<div id="root"></div>', `<div id="root">${bodyHtml}</div>${seedTag}`) : withHead
}

// Try selecting og_cover_path if migration 109 has been applied; otherwise fall back cleanly.
const baseCols = 'id,slug,title,subtitle,description,language,level,category_id,cover_path,trailer_lecture_id,learning_points,requirements,price_egp,compare_at_price_egp,rating_avg,rating_count,students_count,instructor_display_name,featured,published_at,updated_at'
let response = await fetch(`${api}/rest/v1/courses?select=${baseCols},og_cover_path,launch_price_egp,launch_price_starts_at,launch_price_ends_at&status=eq.published&order=published_at.desc`, {
  headers: { apikey: key, Authorization: `Bearer ${key}` },
})
if (!response.ok) {
  response = await fetch(`${api}/rest/v1/courses?select=${baseCols}&status=eq.published&order=published_at.desc`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
  })
}
if (!response.ok) throw new Error(`Could not list published courses for sitemap (${response.status})`)
const rows = await response.json()
if (!Array.isArray(rows)) throw new Error('Unexpected course sitemap response')

const categoryResponse = await fetch(`${api}/rest/v1/course_categories?select=id,slug,name_ar,name_en,position&order=position`, {
  headers: { apikey: key, Authorization: `Bearer ${key}` },
})
if (!categoryResponse.ok) throw new Error(`Could not list course categories (${categoryResponse.status})`)
const categories = await categoryResponse.json()

const published = rows.filter((row) => typeof row.slug === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(row.slug))
const safeCategories = (Array.isArray(categories) ? categories : []).filter((row) => typeof row.slug === 'string' && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(row.slug))

const today = new Date().toISOString().slice(0, 10)
const newestCourseMod = published.reduce((max, row) => {
  const d = typeof row.updated_at === 'string' ? row.updated_at.slice(0, 10) : ''
  return d > max ? d : max
}, today)

const loc = (path, priority, lastmod) =>
  `<url><loc>${ORIGIN}${path}</loc>${lastmod ? `<lastmod>${lastmod.slice(0, 10)}</lastmod>` : ''}<priority>${priority}</priority></url>`

const courseUrls = published.map((row) => loc(`/courses/${row.slug}`, '0.8', row.updated_at || today))
const categoryUrls = safeCategories.map((row) => loc(`/courses?category=${row.slug}`, '0.6', newestCourseMod))
const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${[
  loc('/', '1.0', today),
  loc('/courses', '0.9', newestCourseMod),
  ...courseUrls,
  ...categoryUrls,
  loc('/privacy', '0.3', today),
  loc('/terms.html', '0.3', today),
].join('\n')}\n</urlset>\n`

const sitemapPath = process.argv[2] ?? 'dist/sitemap.xml'
const outDir = dirname(sitemapPath)
writeFileSync(sitemapPath, xml)

const featured = [...published]
  .sort((a, b) => Number(b.featured) - Number(a.featured) || Date.parse(b.published_at ?? '') - Date.parse(a.published_at ?? ''))
  .slice(0, 6)
writeFileSync(join(outDir, 'course-featured.json'), JSON.stringify({
  courses: featured,
  categories: safeCategories,
}))

// Generate static HTML shells for /courses and /courses/<slug> so WhatsApp, Facebook, X, and search engines
// receive per-course Open Graph / Twitter metadata and JSON-LD without running JavaScript.
const portalHtmlPath = process.argv[3]
if (portalHtmlPath && existsSync(portalHtmlPath)) {
  const template = readFileSync(portalHtmlPath, 'utf8')
  const catalogUrl = `${ORIGIN}/courses`
  const catalogTitle = 'Courses | Axiom Academy'
  const catalogDesc = 'Recorded university courses built by Axiom Academy tutors across engineering, medicine, business, finance, and computing in Egypt.'
  const catalogJsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'CollectionPage',
      name: catalogTitle,
      description: catalogDesc,
      url: catalogUrl,
      isPartOf: { '@type': 'WebSite', name: 'Axiom Academy', url: ORIGIN },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Axiom Academy', item: `${ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: 'Courses', item: catalogUrl },
      ],
    },
  ]
  const catalogTags = [
    `    <meta name="robots" content="index, follow" />`,
    `    <title>${escHtml(catalogTitle)}</title>`,
    `    <meta name="description" content="${escHtml(catalogDesc)}" />`,
    `    <link rel="canonical" href="${catalogUrl}" />`,
    `    <link rel="alternate" hreflang="en" href="${catalogUrl}" />`,
    `    <link rel="alternate" hreflang="ar" href="${catalogUrl}" />`,
    `    <link rel="alternate" hreflang="x-default" href="${catalogUrl}" />`,
    `    <meta property="og:type" content="website" />`,
    `    <meta property="og:site_name" content="Axiom Academy" />`,
    `    <meta property="og:title" content="${escHtml(catalogTitle)}" />`,
    `    <meta property="og:description" content="${escHtml(catalogDesc)}" />`,
    `    <meta property="og:url" content="${catalogUrl}" />`,
    `    <meta property="og:image" content="${DEFAULT_OG}" />`,
    `    <meta property="og:image:width" content="1200" />`,
    `    <meta property="og:image:height" content="630" />`,
    `    <meta name="twitter:card" content="summary_large_image" />`,
    `    <meta name="twitter:title" content="${escHtml(catalogTitle)}" />`,
    `    <meta name="twitter:description" content="${escHtml(catalogDesc)}" />`,
    `    <meta name="twitter:image" content="${DEFAULT_OG}" />`,
    ...catalogJsonLd.map((obj) => `    <script type="application/ld+json">${escJsonLd(obj)}</script>`),
  ].join('\n')
  const coursesDir = join(outDir, 'courses')
  mkdirSync(coursesDir, { recursive: true })
  const assetFiles = existsSync(join(outDir, 'assets')) ? readdirSync(join(outDir, 'assets')) : []
  const coursesChunk = assetFiles.find((f) => /^CoursesApp-[\w-]+\.js$/.test(f)) ?? null
  const preloadChunkTag = coursesChunk ? `    <link rel="modulepreload" crossorigin href="/assets/${coursesChunk}" />` : ''
  const seedScriptTag = `<script id="ax-course-seed" type="application/json">${escJsonLd({
    courses: published.map((r) => ({
      ...r,
      learning_points: Array.isArray(r.learning_points) ? r.learning_points : [],
      requirements: Array.isArray(r.requirements) ? r.requirements : [],
      level: r.level ?? 'all',
      students_count: Number(r.students_count ?? 0),
      rating_avg: Number(r.rating_avg ?? 0),
      rating_count: Number(r.rating_count ?? 0),
      status: 'published',
    })),
    categories: safeCategories,
  })}</script>`
  const catalogShell = `<div class="co-app" dir="ltr" lang="en"><header class="co-top"><a href="/" class="co-brand">AXIOM<span>ACADEMY</span></a></header><main class="co-wrap"><section class="co-catalog-head"><p class="co-kicker">AXIOM / Courses</p><h1>Learn on your schedule</h1><p>Explore recorded courses built by Axiom tutors.</p></section></main></div>`
  writeFileSync(join(outDir, 'courses.html'), injectHead(template, catalogTags, catalogShell, '', seedScriptTag))

  const nowMs = Date.now()
  for (const row of published) {
    const courseUrl = `${ORIGIN}/courses/${row.slug}`
    const launchActive = row.launch_price_egp != null
      && Number(row.launch_price_egp) < Number(row.price_egp)
      && (!row.launch_price_starts_at || Date.parse(row.launch_price_starts_at) <= nowMs)
      && (!row.launch_price_ends_at || Date.parse(row.launch_price_ends_at) >= nowMs)
    const activePrice = launchActive ? Number(row.launch_price_egp) : Number(row.price_egp ?? 0)
    const priceLabel = activePrice > 0 ? `${activePrice} EGP` : 'Free'
    const title = `${row.title} | ${priceLabel} | Axiom Academy`
    const desc = (row.subtitle || row.description || catalogDesc).replace(/\s+/g, ' ').trim().slice(0, 200)
    const imagePath = row.og_cover_path || row.cover_path
    const ogImage = imagePath && /^[a-z0-9-]+\/[\w.-]+$/i.test(imagePath)
      ? `${api}/storage/v1/object/public/course-covers/${imagePath}`
      : DEFAULT_OG
    const courseSchema = {
      '@context': 'https://schema.org',
      '@type': 'Course',
      name: row.title,
      description: desc,
      url: courseUrl,
      inLanguage: row.language || 'ar',
      image: ogImage,
      provider: { '@type': 'Organization', name: 'Axiom Academy', sameAs: ORIGIN },
      instructor: { '@type': 'Person', name: row.instructor_display_name || 'Axiom instructor' },
      offers: {
        '@type': 'Offer',
        price: activePrice,
        priceCurrency: 'EGP',
        availability: 'https://schema.org/InStock',
        url: courseUrl,
      },
      ...(Number(row.rating_count) > 0
        ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: Number(row.rating_avg), reviewCount: Number(row.rating_count) } }
        : {}),
    }
    const breadcrumbSchema = {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Axiom Academy', item: `${ORIGIN}/` },
        { '@type': 'ListItem', position: 2, name: 'Courses', item: catalogUrl },
        { '@type': 'ListItem', position: 3, name: row.title, item: courseUrl },
      ],
    }
    const courseTags = [
      `    <meta name="robots" content="index, follow" />`,
      `    <title>${escHtml(title)}</title>`,
      `    <meta name="description" content="${escHtml(desc)}" />`,
      `    <link rel="canonical" href="${courseUrl}" />`,
      `    <link rel="alternate" hreflang="en" href="${courseUrl}" />`,
      `    <link rel="alternate" hreflang="ar" href="${courseUrl}" />`,
      `    <link rel="alternate" hreflang="x-default" href="${courseUrl}" />`,
      `    <meta property="og:type" content="website" />`,
      `    <meta property="og:site_name" content="Axiom Academy" />`,
      `    <meta property="og:title" content="${escHtml(title)}" />`,
      `    <meta property="og:description" content="${escHtml(desc)}" />`,
      `    <meta property="og:url" content="${courseUrl}" />`,
      `    <meta property="og:image" content="${escHtml(ogImage)}" />`,
      `    <meta property="og:image:width" content="1200" />`,
      `    <meta property="og:image:height" content="630" />`,
      `    <meta name="twitter:card" content="summary_large_image" />`,
      `    <meta name="twitter:title" content="${escHtml(title)}" />`,
      `    <meta name="twitter:description" content="${escHtml(desc)}" />`,
      `    <meta name="twitter:image" content="${escHtml(ogImage)}" />`,
      `    <script type="application/ld+json">${escJsonLd(courseSchema)}</script>`,
      `    <script type="application/ld+json">${escJsonLd(breadcrumbSchema)}</script>`,
    ].join('\n')
    const courseShell = `<div class="co-app" dir="ltr" lang="en"><header class="co-top"><a href="/" class="co-brand">AXIOM<span>ACADEMY</span></a></header><main class="co-wrap"><div class="co-detail"><div><p class="co-kicker">Courses</p><h1>${escHtml(row.title)}</h1><p class="co-lead">${escHtml(row.subtitle || '')}</p></div></div></main></div>`
    writeFileSync(join(coursesDir, `${row.slug}.html`), injectHead(template, courseTags, courseShell, preloadChunkTag, seedScriptTag))
  }
  console.log(`Course SEO shells: 1 catalog + ${published.length} course page(s)`)
}

console.log(`Course sitemap: ${courseUrls.length} published course(s), ${categoryUrls.length} category URL(s)`)

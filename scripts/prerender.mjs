import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'vite'

const rootDir = process.cwd()
const distDir = path.join(rootDir, 'dist')
const ssrOutDir = path.join(rootDir, '.ssr-temp')

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function replaceMetaContent(html, attr, key, value) {
  const escaped = escapeHtml(value)
  const re = new RegExp(`(<meta\\s+${attr}="${key}"\\s+content=")[^"]*("\\s*/?>)`, 'i')
  if (re.test(html)) {
    return html.replace(re, `$1${escaped}$2`)
  }
  return html.replace('</head>', `    <meta ${attr}="${key}" content="${escaped}" />\n  </head>`)
}

function applyRouteHead(templateHtml, meta) {
  let html = templateHtml
  const lang = meta.lang ?? 'en'
  const dir = meta.dir ?? (lang === 'ar' ? 'rtl' : 'ltr')
  html = html.replace(/<html\s+lang="[^"]*"(\s+dir="[^"]*")?>/i, `<html lang="${lang}" dir="${dir}">`)

  const title = escapeHtml(meta.title)
  const ogTitle = meta.ogTitle ?? meta.title
  const description = meta.description
  const ogDescription = meta.ogDescription ?? meta.description
  const canonical = escapeHtml(meta.canonical)

  html = html.replace(/<title>[\s\S]*?<\/title>/i, `<title>${title}</title>`)
  html = html.replace(/<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>/i, `<link rel="canonical" href="${canonical}" />`)

  // Update or remove hreflang alternate links
  html = html.replace(/\s*<link\s+rel="alternate"\s+hreflang="[^"]*"\s+href="[^"]*"\s*\/?>/gi, '')
  if (meta.hreflangEn && meta.hreflangAr) {
    const enHref = escapeHtml(meta.hreflangEn)
    const arHref = escapeHtml(meta.hreflangAr)
    const hreflangTags = [
      `    <link rel="alternate" hreflang="en" href="${enHref}" />`,
      `    <link rel="alternate" hreflang="ar" href="${arHref}" />`,
      `    <link rel="alternate" hreflang="x-default" href="${enHref}" />`,
    ].join('\n')
    html = html.replace(/(<link\s+rel="canonical"\s+href="[^"]*"\s*\/?>)/i, `$1\n${hreflangTags}`)
  }

  html = replaceMetaContent(html, 'name', 'description', description)
  html = replaceMetaContent(html, 'property', 'og:title', ogTitle)
  html = replaceMetaContent(html, 'property', 'og:description', ogDescription)
  html = replaceMetaContent(html, 'property', 'og:url', meta.canonical)
  html = replaceMetaContent(html, 'property', 'og:type', meta.ogType ?? 'website')
  html = replaceMetaContent(html, 'property', 'og:locale', meta.locale ?? 'en_GB')
  html = replaceMetaContent(html, 'name', 'twitter:title', ogTitle)
  html = replaceMetaContent(html, 'name', 'twitter:description', ogDescription)

  // Only keep the homepage FAQPage JSON-LD and hero image preload on '/' and '/ar'
  if (meta.path !== '/' && meta.path !== '/ar') {
    html = html.replace(
      /\s*<script type="application\/ld\+json">\s*\{[\s\S]*?"@type":\s*"FAQPage"[\s\S]*?<\/script>/i,
      '',
    )
    html = html.replace(
      /\s*<link\s+rel="preload"\s+as="image"\s+href="\/images\/hero\/main\.avif"[^>]*>/i,
      '',
    )
  }

  return html
}

async function main() {
  await build({
    configFile: path.join(rootDir, 'vite.ssr.config.ts'),
    logLevel: 'warn',
  })

  try {
    const entryPath = path.join(ssrOutDir, 'entry-server.js')
    const { renderPublicRoute, getPrerenderRoutes } = await import(pathToFileURL(entryPath).href)

    const templatePath = path.join(distDir, 'index.html')
    const templateHtml = fs.readFileSync(templatePath, 'utf8')

    const routes = getPrerenderRoutes()
    const clientOnlyClearScript =
      `<script>if((window.Capacitor&&window.Capacitor.isNativePlatform&&window.Capacitor.isNativePlatform())||/^\\/(dashboard|admin|tutor|login)(\\/|$)/.test(location.pathname)){document.getElementById('root').innerHTML=''}</script>`

    for (const routeMeta of routes) {
      const { html: appHtml, meta } = renderPublicRoute(routeMeta.path)
      if (!meta) continue

      let pageHtml = applyRouteHead(templateHtml, meta)
      pageHtml = pageHtml.replace(
        /<div id="root"><\/div>/i,
        `<div id="root">${appHtml}</div>\n    ${clientOnlyClearScript}`,
      )

      const outPath =
        routeMeta.path === '/'
          ? path.join(distDir, 'index.html')
          : path.join(distDir, routeMeta.path.replace(/^\/+/, ''), 'index.html')

      fs.mkdirSync(path.dirname(outPath), { recursive: true })
      fs.writeFileSync(outPath, pageHtml, 'utf8')
    }

    // Automatically generate sitemap.xml for public/ and dist/
    const today = '2026-11-08'
    const sitemapEntries = [
      ...routes.map((r) => ({
        loc: r.canonical,
        lastmod: today,
        changefreq: r.changefreq ?? 'weekly',
        priority: r.priority ?? '0.7',
      })),
      {
        loc: 'https://axiomacademyeg.com/terms.html',
        lastmod: today,
        changefreq: 'monthly',
        priority: '0.3',
      },
    ]

    const sitemapXml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      ...sitemapEntries.map(
        (u) =>
          `  <url>\n    <loc>${u.loc}</loc>\n    <lastmod>${u.lastmod}</lastmod>\n    <changefreq>${u.changefreq}</changefreq>\n    <priority>${u.priority}</priority>\n  </url>`,
      ),
      '</urlset>',
      '',
    ].join('\n')

    fs.writeFileSync(path.join(rootDir, 'public', 'sitemap.xml'), sitemapXml, 'utf8')
    fs.writeFileSync(path.join(distDir, 'sitemap.xml'), sitemapXml, 'utf8')

    console.log(`[prerender] Rendered ${routes.length} public route(s) and wrote sitemap.xml (${sitemapEntries.length} URLs).`)
  } finally {
    fs.rmSync(ssrOutDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error('[prerender] Failed:', err)
  fs.rmSync(ssrOutDir, { recursive: true, force: true })
  process.exit(1)
})

/**
 * Build-time prerender for the public static routes (SEO).
 *
 * The SPA ships one index.html whose <head> describes the home page and whose <body> is empty.
 * Crawlers that don't run JavaScript (Bing, most social/AI crawlers) therefore see the same title
 * and no content on every route. After `vite build` writes dist/index.html, this plugin writes a
 * copy per route in src/seo/staticPages.ts with that route's title, description, OG/Twitter tags,
 * canonical, and JSON-LD, plus a small static body (h1, intro, nav links) that React's createRoot
 * replaces on load. No Cloudflare Worker involvement: Worker runs are budget-limited.
 *
 * Files go to dist/_prerender/<slug>.html, and SWA rewrite routes for them are appended to
 * dist/staticwebapp.config.json. Explicit rewrites avoid relying on SWA's directory-index and
 * trailing-slash behaviour, which could 301 /tunes to /tunes/ and fight the canonical URLs.
 *
 * The root index.html is left as-is on purpose. It is also the navigationFallback for every
 * dynamic route (/tunes/{id}, /group/{id}, ...), so a home-page canonical or body baked into it
 * would be wrong for all of them.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { Plugin } from 'vite'
import { STATIC_NAV_LINKS, prerenderedPages, type StaticPage } from '../src/seo/staticPages.ts'
import { absoluteUrl, buildFullTitle, DEFAULT_OG_IMAGE } from '../src/seo/site.ts'

export const PRERENDER_DIR = '_prerender'

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function setMeta(html: string, attr: 'name' | 'property', key: string, value: string): string {
  const re = new RegExp(`(<meta\\s+${attr}="${key}"\\s+content=")[^"]*(")`)
  if (!re.test(html)) {
    throw new Error(`[prerender] index.html is missing <meta ${attr}="${key}">`)
  }
  return html.replace(re, (_m, open: string, close: string) => `${open}${escapeHtml(value)}${close}`)
}

/** Turns the built index.html into the prerendered document for one static page. */
export function renderStaticPage(template: string, page: StaticPage): string {
  const { meta } = page
  const fullTitle = buildFullTitle(meta.title, meta.rawTitle)
  const canonical = absoluteUrl(meta.canonicalPath)!
  const ogImage = meta.ogImage ?? DEFAULT_OG_IMAGE

  if (!/<title>[^<]*<\/title>/.test(template)) throw new Error('[prerender] index.html has no <title>')
  if (!template.includes('<div id="app"></div>')) throw new Error('[prerender] index.html has no empty #app')

  let html = template.replace(/<title>[^<]*<\/title>/, `<title>${escapeHtml(fullTitle)}</title>`)
  html = setMeta(html, 'name', 'description', meta.description)
  html = setMeta(html, 'property', 'og:type', meta.ogType ?? 'website')
  html = setMeta(html, 'property', 'og:title', fullTitle)
  html = setMeta(html, 'property', 'og:description', meta.description)
  html = setMeta(html, 'property', 'og:image', ogImage)
  html = setMeta(html, 'name', 'twitter:title', fullTitle)
  html = setMeta(html, 'name', 'twitter:description', meta.description)
  html = setMeta(html, 'name', 'twitter:image', ogImage)

  // Same selectors usePageMeta upserts, so the runtime takes these elements over, not duplicates them.
  const headExtras = [
    `<link rel="canonical" href="${escapeHtml(canonical)}" />`,
    `<meta property="og:url" content="${escapeHtml(canonical)}" />`,
  ]
  if (meta.jsonLd) {
    const json = JSON.stringify(meta.jsonLd).replace(/</g, '\\u003c')
    headExtras.push(`<script type="application/ld+json" data-sessionr-jsonld="true">${json}</script>`)
  }
  html = html.replace('</head>', `\n    ${headExtras.join('\n    ')}\n  </head>`)

  const nav = [...(page.links ?? []), ...STATIC_NAV_LINKS]
    .filter((l, i, all) => l.href !== meta.canonicalPath && all.findIndex((o) => o.href === l.href) === i)
    .map((l) => `<li><a href="${escapeHtml(l.href)}">${escapeHtml(l.label)}</a></li>`)
    .join('')
  const body =
    `<main><h1>${escapeHtml(page.heading)}</h1><p>${escapeHtml(page.intro)}</p>` +
    `<nav aria-label="sessionr"><ul>${nav}</ul></nav></main>`
  return html.replace('<div id="app"></div>', `<div id="app">${body}</div>`)
}

export function prerenderFileName(route: string): string {
  return `${route.replace(/^\//, '').replace(/\//g, '-')}.html`
}

interface SwaRoute {
  route: string
  rewrite?: string
  headers?: Record<string, string>
}

export function prerenderStaticRoutes(): Plugin {
  let outDir = ''
  return {
    name: 'sessionr-prerender-static-routes',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    writeBundle() {
      const template = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8')
      const targetDir = path.join(outDir, PRERENDER_DIR)
      fs.mkdirSync(targetDir, { recursive: true })

      const routes: SwaRoute[] = []
      for (const [route, page] of prerenderedPages()) {
        const file = prerenderFileName(route)
        fs.writeFileSync(path.join(targetDir, file), renderStaticPage(template, page))
        routes.push({
          route,
          rewrite: `/${PRERENDER_DIR}/${file}`,
          headers: { 'Cache-Control': 'no-cache' },
        })
      }

      // Prepend so these exact matches win over any broader rule in the source config.
      const configPath = path.join(outDir, 'staticwebapp.config.json')
      const swa = JSON.parse(fs.readFileSync(configPath, 'utf8')) as { routes?: SwaRoute[] }
      swa.routes = [...routes, ...(swa.routes ?? [])]
      fs.writeFileSync(configPath, `${JSON.stringify(swa, null, 2)}\n`)

      console.log(`[prerender] wrote ${routes.length} static routes to ${PRERENDER_DIR}/`)
    },
  }
}

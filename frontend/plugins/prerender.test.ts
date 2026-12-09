import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { renderStaticPage, prerenderFileName, escapeHtml } from './prerender'
import { STATIC_PAGES, STATIC_NAV_LINKS, prerenderedPages } from '../src/seo/staticPages'
import { isIndexableHost } from '../src/seo/site'

// The source index.html carries every tag the plugin rewrites; the built one only adds asset links.
const template = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8')

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, 'text/html')
}

describe('renderStaticPage', () => {
  for (const [route, page] of prerenderedPages()) {
    it(`bakes route-specific head and body for ${route}`, () => {
      const doc = parse(renderStaticPage(template, page))
      const canonical = `https://sessionr.org${route}`

      expect(doc.title).toContain(page.meta.title)
      expect(doc.querySelector('meta[name="description"]')?.getAttribute('content')).toBe(page.meta.description)
      expect(doc.querySelector('meta[property="og:title"]')?.getAttribute('content')).toBe(doc.title)
      expect(doc.querySelector('meta[name="twitter:description"]')?.getAttribute('content')).toBe(page.meta.description)
      expect(doc.querySelectorAll('link[rel="canonical"]')).toHaveLength(1)
      expect(doc.querySelector('link[rel="canonical"]')?.getAttribute('href')).toBe(canonical)
      expect(doc.querySelector('meta[property="og:url"]')?.getAttribute('content')).toBe(canonical)
      expect(doc.querySelector('#app h1')?.textContent).toBe(page.heading)
      expect(doc.querySelector(`#app a[href="${route}"]`)).toBeNull()

      const ld = doc.querySelector('script[type="application/ld+json"][data-sessionr-jsonld="true"]')
      if (page.meta.jsonLd) {
        expect(JSON.parse(ld!.textContent!)).toEqual(page.meta.jsonLd)
      } else {
        expect(ld).toBeNull()
      }
    })
  }

  it('escapes HTML in titles and copy', () => {
    const html = renderStaticPage(template, {
      meta: { title: 'A & <b>', description: '"quoted"', canonicalPath: '/x', jsonLd: { name: '</script>' } },
      heading: '<script>alert(1)</script>',
      intro: 'x',
    })
    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).not.toContain('{"name":"</script>"}')
    expect(parse(html).title).toBe('A & <b> · sessionr')
  })

  it('gives each type hub links to its sibling types', () => {
    const [, reels] = prerenderedPages().find(([route]) => route === '/tunes/type/reels')!
    const doc = parse(renderStaticPage(template, reels))
    expect(doc.querySelector('#app a[href="/tunes/type/jigs"]')).not.toBeNull()
    expect(doc.querySelector('#app a[href="/tunes/type/reels"]')).toBeNull()
    expect(prerenderedPages().map(([r]) => r)).toContain('/tunes/type/slip-jigs')
  })

  it('maps routes to flat file names', () => {
    expect(prerenderFileName('/practice/ear')).toBe('practice-ear.html')
    expect(prerenderFileName('/tunes')).toBe('tunes.html')
  })

  it('escapeHtml covers attribute and text metacharacters', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;')
  })
})

describe('static page registry', () => {
  it('links every prerendered route from the shared nav', () => {
    const hrefs = new Set(STATIC_NAV_LINKS.map((l) => l.href))
    for (const route of Object.keys(STATIC_PAGES)) expect(hrefs.has(route)).toBe(true)
  })

  it('uses each route as its own canonical path', () => {
    for (const [route, page] of Object.entries(STATIC_PAGES)) expect(page.meta.canonicalPath).toBe(route)
  })
})

describe('isIndexableHost', () => {
  it('only indexes the production domain (and local dev)', () => {
    expect(isIndexableHost('sessionr.org')).toBe(true)
    expect(isIndexableHost('localhost')).toBe(true)
    expect(isIndexableHost('gentle-ocean-00d78e21e.7.azurestaticapps.net')).toBe(false)
    expect(isIndexableHost('www.sessionr.org')).toBe(false)
  })
})

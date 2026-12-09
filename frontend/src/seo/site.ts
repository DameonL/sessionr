/**
 * Site-wide SEO constants and helpers. Free of React and browser APIs so the build-time
 * prerender plugin (build/prerender.ts, loaded by vite.config.ts in Node) can import it too.
 */

export const SITE_ORIGIN = 'https://sessionr.org'
export const CANONICAL_HOST = 'sessionr.org'
export const DEFAULT_TITLE = 'sessionr — Traditional Music Repertoire, Tune Library & Practice Room'
export const DEFAULT_DESCRIPTION =
  'Browse traditional tunes in ABC notation, identify tunes by microphone, build session sets, train your ear, and connect with local music sessions.'
export const DEFAULT_OG_IMAGE = `${SITE_ORIGIN}/og-image.png`

export type JsonLd = Record<string, unknown> | Array<Record<string, unknown>>

export interface PageMetaOptions {
  /** Page title; `" · sessionr"` is appended unless `rawTitle` is true. */
  title?: string
  rawTitle?: boolean
  description?: string
  /** Path starting with `/` (and optional canonical query string). Omitted when `noindex`. */
  canonicalPath?: string
  /** Defaults to `'index, follow'`. */
  robots?: string
  ogType?: string
  ogImage?: string
  /** Optional Schema.org JSON-LD payload(s). */
  jsonLd?: JsonLd | null
}

export function buildFullTitle(title?: string, rawTitle?: boolean): string {
  if (!title) return DEFAULT_TITLE
  if (rawTitle || title.endsWith('· sessionr') || title === 'sessionr') return title
  return `${title} · sessionr`
}

export function absoluteUrl(path?: string): string | null {
  if (!path) return null
  return `${SITE_ORIGIN}${path.startsWith('/') ? path : `/${path}`}`
}

/**
 * False when the page is served from a host search engines must not index. The Azure SWA default
 * hostname (*.azurestaticapps.net) serves content identical to sessionr.org, so it is noindexed to
 * keep it from competing in search results. Local dev hosts are left alone. Mirrored by the inline
 * script in index.html, which covers the raw HTML before the bundle runs.
 */
export function isIndexableHost(hostname: string): boolean {
  return hostname === CANONICAL_HOST || hostname === 'localhost' || hostname === '127.0.0.1'
}

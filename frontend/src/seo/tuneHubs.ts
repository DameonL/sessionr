/**
 * Tune-type and key landing pages: /tunes/type/reels and /tunes/type/reels/d-major.
 *
 * Slugs mirror api/Shared/Services/TuneHubSlugs.cs; both sides are pinned by the same test vectors
 * (tuneHubs.test.ts / TuneHubSlugsTests.cs). Node-safe (no React, no DOM) so the build-time
 * prerender plugin can import it.
 */
import { SITE_ORIGIN, type JsonLd } from './site.ts'

/**
 * Type+key pages with fewer tunes than this are noindexed (thin content). Keep in step with
 * MinKeyHubTunes in api/Public/Functions/Sitemap/Get.cs, which keeps them out of the sitemap.
 */
export const MIN_INDEXABLE_KEY_HUB_TUNES = 10

export interface TypeHub {
  /** TuneType enum name, as the API uses it. */
  type: string
  slug: string
  /** Plural display name. */
  label: string
  /** Factual one-paragraph introduction shown on the page and in its prerendered HTML. */
  blurb: string
}

export const TYPE_HUBS: TypeHub[] = [
  {
    type: 'Reel',
    slug: 'reels',
    label: 'Reels',
    blurb:
      'Reels are the most common dance tunes in Irish and Scottish sessions: brisk tunes in 4/4 (often written in cut time), usually built from two eight-bar parts that are each played twice.',
  },
  {
    type: 'Jig',
    slug: 'jigs',
    label: 'Jigs',
    blurb:
      'Double jigs are tunes in 6/8 time with a lilting, triplet-based rhythm, and a staple of Irish sessions and set dancing.',
  },
  {
    type: 'SlipJig',
    slug: 'slip-jigs',
    label: 'Slip Jigs',
    blurb:
      'Slip jigs are in 9/8 time, three groups of three in every bar, which gives them a light, flowing feel.',
  },
  {
    type: 'Hornpipe',
    slug: 'hornpipes',
    label: 'Hornpipes',
    blurb:
      'Hornpipes are in 4/4 with a dotted, swung rhythm. They are played slower than reels, and each part usually ends on three strong beats.',
  },
  {
    type: 'Polka',
    slug: 'polkas',
    label: 'Polkas',
    blurb:
      'Polkas are quick tunes in 2/4, closely associated with the Sliabh Luachra region on the Cork–Kerry border.',
  },
  {
    type: 'Slide',
    slug: 'slides',
    label: 'Slides',
    blurb:
      'Slides are fast tunes in 12/8, tied to Sliabh Luachra and the set dances of Kerry.',
  },
  {
    type: 'Waltz',
    slug: 'waltzes',
    label: 'Waltzes',
    blurb: 'Waltzes are tunes in 3/4 time for couple dancing, often heard toward the end of a session.',
  },
  {
    type: 'March',
    slug: 'marches',
    label: 'Marches',
    blurb:
      'Marches come in several meters, including 2/4, 4/4 and 6/8, from brisk pipe marches to slower processional tunes.',
  },
  {
    type: 'Strathspey',
    slug: 'strathspeys',
    label: 'Strathspeys',
    blurb:
      'Strathspeys are Scottish tunes in 4/4 marked by the "Scotch snap", a short note followed by a dotted long one. They are often played leading into a reel.',
  },
  {
    type: 'Barndance',
    slug: 'barndances',
    label: 'Barndances',
    blurb:
      'Barndances, related to the schottische and sometimes called Germans, are in 4/4 with a relaxed, bouncy feel somewhere between a hornpipe and a reel.',
  },
  {
    type: 'Mazurka',
    slug: 'mazurkas',
    label: 'Mazurkas',
    blurb:
      'Mazurkas are in 3/4 with an accent on the second beat, and live on in the fiddle tradition of Donegal.',
  },
  {
    type: 'Air',
    slug: 'airs',
    label: 'Airs',
    blurb:
      'Airs are slow, freely-timed melodies, many of them song tunes, played expressively rather than for dancing.',
  },
]

const TYPE_BY_SLUG = new Map(TYPE_HUBS.map((h) => [h.slug, h]))
const TYPE_BY_NAME = new Map(TYPE_HUBS.map((h) => [h.type, h]))

export function typeHubBySlug(slug: string | undefined): TypeHub | undefined {
  return slug ? TYPE_BY_SLUG.get(slug.toLowerCase()) : undefined
}

export function typeHubForType(tuneType: string | undefined): TypeHub | undefined {
  return tuneType ? TYPE_BY_NAME.get(tuneType) : undefined
}

/** Every spelling of a mode, mapped to its slug word. Matches abcTools.ts MODE_ALIASES. */
const MODE_WORDS: Record<string, string> = {
  '': 'major',
  maj: 'major',
  major: 'major',
  ion: 'major',
  ionian: 'major',
  m: 'minor',
  min: 'minor',
  minor: 'minor',
  aeo: 'minor',
  aeolian: 'minor',
  mix: 'mixolydian',
  mixolydian: 'mixolydian',
  dor: 'dorian',
  dorian: 'dorian',
  phr: 'phrygian',
  phrygian: 'phrygian',
  lyd: 'lydian',
  lydian: 'lydian',
  loc: 'locrian',
  locrian: 'locrian',
}

const MODE_NAMES = new Set(Object.values(MODE_WORDS))
const KEY_PATTERN = /^\s*([A-Ga-g])\s*([#b♯♭]?)\s*([A-Za-z ]*?)\s*$/

/** "Em" → "e-minor", "F#min" → "f-sharp-minor"; null for keys that get no hub ("HP", "none"). */
export function keySlug(key: string | null | undefined): string | null {
  if (!key) return null
  const match = KEY_PATTERN.exec(key)
  if (!match) return null
  const modeWord = MODE_WORDS[match[3].replace(/ /g, '').toLowerCase()]
  if (!modeWord) return null
  const accidental = match[2] === '#' || match[2] === '♯' ? '-sharp' : match[2] === 'b' || match[2] === '♭' ? '-flat' : ''
  return `${match[1].toLowerCase()}${accidental}-${modeWord}`
}

/** "f-sharp-minor" → "F♯ Minor"; null when the slug isn't one keySlug can produce. */
export function keySlugLabel(slug: string | undefined): string | null {
  const match = /^([a-g])(?:-(sharp|flat))?-([a-z]+)$/.exec(slug ?? '')
  if (!match || !MODE_NAMES.has(match[3])) return null
  const accidental = match[2] === 'sharp' ? '♯' : match[2] === 'flat' ? '♭' : ''
  return `${match[1].toUpperCase()}${accidental} ${match[3][0].toUpperCase()}${match[3].slice(1)}`
}

export function typeHubPath(hub: TypeHub, key?: string | null): string {
  return key ? `/tunes/type/${hub.slug}/${key}` : `/tunes/type/${hub.slug}`
}

export interface HubMeta {
  title: string
  description: string
  heading: string
  canonicalPath: string
  jsonLd: JsonLd
}

function hubJsonLd(name: string, path: string, crumbs: Array<{ name: string; path: string }>): JsonLd {
  return [
    { '@context': 'https://schema.org', '@type': 'CollectionPage', name, url: `${SITE_ORIGIN}${path}` },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: crumbs.map((c, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        name: c.name,
        item: `${SITE_ORIGIN}${c.path}`,
      })),
    },
  ]
}

export function typeHubMeta(hub: TypeHub): HubMeta {
  const path = typeHubPath(hub)
  return {
    title: `Traditional ${hub.label} — Sheet Music & ABC`,
    description: `Browse traditional ${hub.label.toLowerCase()} with ABC notation, sheet music, and audio playback. ${hub.blurb}`,
    heading: `Traditional ${hub.label}`,
    canonicalPath: path,
    jsonLd: hubJsonLd(`Traditional ${hub.label}`, path, [
      { name: 'Home', path: '/' },
      { name: 'Tune Library', path: '/tunes' },
      { name: hub.label, path },
    ]),
  }
}

export function keyHubMeta(hub: TypeHub, slug: string, keyLabel: string): HubMeta {
  const path = typeHubPath(hub, slug)
  const name = `${hub.label} in ${keyLabel}`
  return {
    title: `${name} — Traditional Tunes & ABC`,
    description: `Traditional ${hub.label.toLowerCase()} in ${keyLabel}, with ABC notation, sheet music, and audio playback. Find tunes to learn or to pair in a set.`,
    heading: name,
    canonicalPath: path,
    jsonLd: hubJsonLd(name, path, [
      { name: 'Home', path: '/' },
      { name: 'Tune Library', path: '/tunes' },
      { name: hub.label, path: typeHubPath(hub) },
      { name: keyLabel, path },
    ]),
  }
}

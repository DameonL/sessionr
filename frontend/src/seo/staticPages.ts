/**
 * Meta and fallback body copy for the public static routes.
 *
 * Single source of truth for two consumers:
 *  - the route views, which pass `meta` to usePageMeta at runtime;
 *  - build/prerender.ts, which bakes the same head tags plus a small static body into
 *    per-route HTML so crawlers that don't run JavaScript see real content.
 *
 * Keep `heading` and `intro` faithful to what the rendered page shows. The static body is replaced
 * by React on load, and it must not say anything the live page doesn't (search engines treat that
 * as cloaking).
 */
import { SITE_ORIGIN, type PageMetaOptions } from './site.ts'
import { TYPE_HUBS, typeHubMeta, typeHubPath } from './tuneHubs.ts'
import { SESSIONS_INDEX_META } from './locations.ts'

export interface StaticPage {
  meta: PageMetaOptions & { title: string; description: string; canonicalPath: string }
  heading: string
  intro: string
  /** Page-specific links rendered before the site-wide nav in the prerendered body. */
  links?: Array<{ href: string; label: string }>
}

const TYPE_HUB_LINKS = TYPE_HUBS.map((hub) => ({ href: typeHubPath(hub), label: hub.label }))

const webApp = (name: string, path: string) => ({
  '@context': 'https://schema.org',
  '@type': 'WebApplication',
  name,
  url: `${SITE_ORIGIN}${path}`,
  applicationCategory: 'MusicApplication',
  operatingSystem: 'Any',
})

export const STATIC_PAGES = {
  '/tunes': {
    meta: {
      title: 'Tune Library — Search Traditional Tunes',
      description:
        'Search traditional Irish, Scottish, and folk tunes by title, alternate name, or rhythm type, and play ABC sheet music right in your browser.',
      canonicalPath: '/tunes',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: 'sessionr Tune Library',
        url: `${SITE_ORIGIN}/tunes`,
        description: 'Searchable library of traditional music tunes in ABC notation.',
      },
    },
    heading: 'Tune Library',
    intro:
      'Search traditional Irish, Scottish, and folk tunes by title, alternate name, or rhythm type, and play ABC sheet music right in your browser.',
    links: TYPE_HUB_LINKS,
  },
  '/tunes/popular': {
    meta: {
      title: 'Most Popular Session Tunes',
      description:
        'Explore the most popular traditional Irish, Scottish, and folk tunes played in sessions, complete with ABC sheet music and audio playback.',
      canonicalPath: '/tunes/popular',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: 'Most Popular Session Tunes',
        url: `${SITE_ORIGIN}/tunes/popular`,
      },
    },
    heading: 'Most Popular Session Tunes',
    intro:
      'Explore the most popular traditional Irish, Scottish, and folk tunes played in sessions, complete with ABC sheet music and audio playback.',
  },
  '/tunes/newest': {
    meta: {
      title: 'Newest Traditional Tunes',
      description: 'Browse the newest traditional tunes added to the sessionr ABC notation library.',
      canonicalPath: '/tunes/newest',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: 'Newest Traditional Tunes',
        url: `${SITE_ORIGIN}/tunes/newest`,
      },
    },
    heading: 'Newest Traditional Tunes',
    intro: 'Browse the newest traditional tunes added to the sessionr ABC notation library.',
  },
  '/identify': {
    meta: {
      title: 'Identify a Traditional Tune by Microphone',
      description:
        'Play or hum a traditional Irish reel, jig, or folk melody into your microphone to identify the tune name and view its ABC sheet music.',
      canonicalPath: '/identify',
      jsonLd: webApp('sessionr Tune Identifier', '/identify'),
    },
    heading: "What's That Tune?",
    intro:
      'Play or hum a traditional Irish reel, jig, or folk melody into your microphone to identify the tune name and view its ABC sheet music.',
  },
  '/practice/ear': {
    meta: {
      title: 'Learn Traditional Tunes by Ear — Ear Training',
      description:
        'Practice traditional Irish and folk melodies phrase-by-phrase by ear with interactive pitch detection and ABC tune playback.',
      canonicalPath: '/practice/ear',
      jsonLd: webApp('sessionr Ear Training', '/practice/ear'),
    },
    heading: 'Practice Room — Ear Training',
    intro:
      'Practice traditional Irish and folk melodies phrase-by-phrase by ear with interactive pitch detection and ABC tune playback.',
  },
  '/practice/intervals': {
    meta: {
      title: 'Musical Interval Ear Trainer',
      description:
        'Train your ear to recognize musical intervals by sight and sound with customizable drills for traditional musicians.',
      canonicalPath: '/practice/intervals',
      jsonLd: webApp('sessionr Interval Trainer', '/practice/intervals'),
    },
    heading: 'Practice Room — Interval Trainer',
    intro:
      'Train your ear to recognize musical intervals by sight and sound with customizable drills for traditional musicians.',
  },
  '/practice/fretboard': {
    meta: {
      title: 'Fretboard & Hand-Position Mapper',
      description:
        'Map traditional tunes onto fiddle, mandolin, tenor banjo, Irish bouzouki, or guitar fretboards and discover where hand shifts beat high-note reaches.',
      canonicalPath: '/practice/fretboard',
      jsonLd: webApp('sessionr Fretboard Mapper', '/practice/fretboard'),
    },
    heading: 'Practice Room — Fretboard Mapper',
    intro:
      'Map traditional tunes onto fiddle, mandolin, tenor banjo, Irish bouzouki, or guitar fretboards and discover where hand shifts beat high-note reaches.',
  },
  '/groups': {
    meta: {
      title: 'Traditional Music Session Groups',
      description:
        'Discover public traditional music session groups, view meeting calendars and shared tune lists, and connect with local players.',
      canonicalPath: '/groups',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'CollectionPage',
        name: 'Traditional Music Session Groups',
        url: `${SITE_ORIGIN}/groups`,
      },
    },
    heading: 'Session Groups',
    intro:
      'Discover public traditional music session groups, view meeting calendars and shared tune lists, and connect with local players.',
  },
  '/sessions': {
    meta: {
      title: SESSIONS_INDEX_META.title,
      description: SESSIONS_INDEX_META.description,
      canonicalPath: '/sessions',
      jsonLd: SESSIONS_INDEX_META.jsonLd,
    },
    heading: SESSIONS_INDEX_META.heading,
    intro:
      'Find a traditional music session near you. Each group lists its meeting times, shared tune list, and set lists.',
  },
  '/privacy': {
    meta: {
      title: 'Privacy Policy',
      description:
        'Privacy Policy for sessionr (sessionr.org): what account data is stored, how microphone and camera access stay on your device, offline PWA storage, and how to contact us.',
      canonicalPath: '/privacy',
    },
    heading: 'Privacy Policy',
    intro:
      'What account data sessionr stores, how microphone and camera access stay on your device, offline PWA storage, and how to contact us.',
  },
} satisfies Record<string, StaticPage>

export type StaticPagePath = keyof typeof STATIC_PAGES

/** Site-wide links rendered in every prerendered body, for crawler link discovery. */
export const STATIC_NAV_LINKS: Array<{ href: string; label: string }> = [
  { href: '/', label: 'Home' },
  { href: '/tunes', label: 'Tune Search' },
  { href: '/tunes/popular', label: 'Popular Tunes' },
  { href: '/tunes/newest', label: 'Newest Tunes' },
  { href: '/identify', label: 'Tune Identifier' },
  { href: '/practice/ear', label: 'Ear Training' },
  { href: '/practice/intervals', label: 'Interval Trainer' },
  { href: '/practice/fretboard', label: 'Fretboard Mapper' },
  { href: '/groups', label: 'Session Groups' },
  { href: '/sessions', label: 'Sessions by Location' },
  { href: '/privacy', label: 'Privacy Policy' },
]

/**
 * The tune-type landing pages (/tunes/type/reels, ...) as prerender entries. Type+key pages aren't
 * prerendered: which keys deserve a page depends on live data, so they render client-side only.
 */
export function typeHubPages(): Array<[string, StaticPage]> {
  return TYPE_HUBS.map((hub) => {
    const meta = typeHubMeta(hub)
    return [
      meta.canonicalPath,
      {
        meta: { title: meta.title, description: meta.description, canonicalPath: meta.canonicalPath, jsonLd: meta.jsonLd },
        heading: meta.heading,
        intro: hub.blurb,
        links: TYPE_HUB_LINKS.filter((l) => l.href !== meta.canonicalPath),
      },
    ]
  })
}

/** Every route the build prerenders. */
export function prerenderedPages(): Array<[string, StaticPage]> {
  return [...(Object.entries(STATIC_PAGES) as Array<[string, StaticPage]>), ...typeHubPages()]
}

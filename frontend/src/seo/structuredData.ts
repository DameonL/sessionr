/**
 * Schema.org JSON-LD builders for public pages. Pure functions so they can be unit-tested.
 *
 * The Cloudflare Worker (infra/cloudflare-worker/seo-edge-worker.ts) emits its own
 * MusicComposition / MusicGroup blocks for bot user agents. Keep the core entity fields here
 * consistent with it; the extras below (breadcrumbs, events) are additive.
 */
import { SITE_ORIGIN } from './site'
import { typeHubForType, typeHubPath } from './tuneHubs'

type Ld = Record<string, unknown>

const MAX_EVENTS = 10

export function breadcrumbList(items: Array<{ name: string; path: string }>): Ld {
  return {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: items.map((item, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: item.name,
      item: `${SITE_ORIGIN}${item.path}`,
    })),
  }
}

export function tuneJsonLd(
  tune: { tuneId: string; title: string; key: string; aliases: string[]; tuneType?: string },
  typeLabel: string,
): Ld[] {
  const url = `${SITE_ORIGIN}/tunes/${tune.tuneId}`
  const hub = typeHubForType(tune.tuneType)
  return [
    {
      '@context': 'https://schema.org',
      '@type': 'MusicComposition',
      name: tune.title,
      ...(tune.aliases.length > 0 ? { alternateName: tune.aliases } : {}),
      musicalKey: tune.key,
      genre: ['Traditional music', typeLabel],
      url,
      isPartOf: { '@type': 'CollectionPage', name: 'sessionr Tune Library', url: `${SITE_ORIGIN}/tunes` },
    },
    breadcrumbList([
      { name: 'Home', path: '/' },
      { name: 'Tune Library', path: '/tunes' },
      ...(hub ? [{ name: hub.label, path: typeHubPath(hub) }] : []),
      { name: tune.title, path: `/tunes/${tune.tuneId}` },
    ]),
  ]
}

export interface GroupForLd {
  groupId: string
  name: string
  description?: string | null
  city?: string | null
  region?: string | null
  countryCode?: string | null
}

export interface SessionForLd {
  groupSessionId: string
  title: string
  location: string | null
  /** ISO timestamp; must already carry a zone (use parseServerDate on server values). */
  startsAt: Date
  notes: string | null
  isCancelled: boolean
}

/**
 * The group itself plus one Event per upcoming dated session. Google's event guidelines want each
 * occurrence marked up separately with a concrete startDate, which is what group sessions are.
 * Recurring schedule rules aren't expanded here.
 */
export function groupJsonLd(group: GroupForLd, sessions: SessionForLd[], now: Date = new Date()): Ld[] {
  const url = `${SITE_ORIGIN}/group/${group.groupId}`
  const organizer = { '@type': 'Organization', name: group.name, url }
  const locality = group.city
    ? {
        '@type': 'PostalAddress',
        addressLocality: group.city,
        ...(group.region ? { addressRegion: group.region } : {}),
        ...(group.countryCode ? { addressCountry: group.countryCode } : {}),
      }
    : undefined

  const groupLd: Ld = {
    '@context': 'https://schema.org',
    '@type': 'MusicGroup',
    name: group.name,
    ...(group.description ? { description: group.description } : {}),
    ...(group.city ? { location: { '@type': 'Place', name: group.city } } : {}),
    url,
  }

  const events: Ld[] = sessions
    .filter((s) => !s.isCancelled && s.startsAt.getTime() >= now.getTime())
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())
    .slice(0, MAX_EVENTS)
    .map((s) => ({
      '@context': 'https://schema.org',
      '@type': 'Event',
      name: s.title.toLowerCase().includes(group.name.toLowerCase()) ? s.title : `${s.title} — ${group.name}`,
      startDate: s.startsAt.toISOString(),
      eventStatus: 'https://schema.org/EventScheduled',
      eventAttendanceMode: 'https://schema.org/OfflineEventAttendanceMode',
      location: {
        '@type': 'Place',
        name: s.location || group.city || group.name,
        ...(locality ? { address: locality } : {}),
      },
      ...(s.notes ? { description: s.notes.slice(0, 300) } : {}),
      organizer,
      url,
    }))

  return [groupLd, ...events]
}

/** Publisher identity for the home page. */
export const ORGANIZATION_LD: Ld = {
  '@context': 'https://schema.org',
  '@type': 'Organization',
  name: 'sessionr',
  url: SITE_ORIGIN,
  logo: `${SITE_ORIGIN}/icon-512x512.png`,
}

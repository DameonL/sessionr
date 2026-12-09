/**
 * Session-group locations (country → optional region → city) and the /sessions landing pages.
 *
 * Slug rules mirror GroupLocation.Slug in api/Shared/Services/GroupLocation.cs; both sides are
 * pinned by the same test vectors (locations.test.ts / GroupLocationTests.cs).
 */
import { SITE_ORIGIN, type JsonLd } from './site.ts'

/** ISO 3166-1 alpha-2 codes offered in the country picker (uninhabited territories left out). */
export const COUNTRY_CODES = (
  'AD AE AF AG AI AL AM AO AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT ' +
  'BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ' +
  'ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GT GU GW GY HK HN HR HT HU ID IE ' +
  'IL IM IN IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY ' +
  'MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR ' +
  'NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK ' +
  'SL SM SN SO SR SS ST SV SX SY SZ TC TD TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG US UY UZ VA VC ' +
  'VE VG VI VN VU WF WS YE YT ZA ZM ZW'
).split(' ')

let displayNames: Intl.DisplayNames | null | undefined

/** "IE" → "Ireland". Falls back to the code where Intl.DisplayNames is unavailable. */
export function countryName(code: string | null | undefined): string {
  if (!code) return ''
  const upper = code.toUpperCase()
  if (displayNames === undefined) {
    try {
      displayNames = new Intl.DisplayNames(['en'], { type: 'region' })
    } catch {
      displayNames = null
    }
  }
  return displayNames?.of(upper) ?? upper
}

/** Countries sorted by display name, for the picker. */
export function countryOptions(): Array<{ code: string; name: string }> {
  return COUNTRY_CODES.map((code) => ({ code, name: countryName(code) })).sort((a, b) =>
    a.name.localeCompare(b.name, 'en'),
  )
}

/**
 * Fixed region lists where a free-text field would split one place across spellings ("OR" vs
 * "Oregon"). Other countries get a free-text region.
 */
export const REGION_OPTIONS: Record<string, { label: string; regions: string[] }> = {
  IE: {
    label: 'County',
    regions: [
      'Carlow', 'Cavan', 'Clare', 'Cork', 'Donegal', 'Dublin', 'Galway', 'Kerry', 'Kildare', 'Kilkenny',
      'Laois', 'Leitrim', 'Limerick', 'Longford', 'Louth', 'Mayo', 'Meath', 'Monaghan', 'Offaly',
      'Roscommon', 'Sligo', 'Tipperary', 'Waterford', 'Westmeath', 'Wexford', 'Wicklow',
    ],
  },
  GB: { label: 'Nation', regions: ['England', 'Northern Ireland', 'Scotland', 'Wales'] },
  US: {
    label: 'State',
    regions: [
      'Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware',
      'District of Columbia', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois', 'Indiana', 'Iowa',
      'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota',
      'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey',
      'New Mexico', 'New York', 'North Carolina', 'North Dakota', 'Ohio', 'Oklahoma', 'Oregon',
      'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah',
      'Vermont', 'Virginia', 'Washington', 'West Virginia', 'Wisconsin', 'Wyoming',
    ],
  },
  CA: {
    label: 'Province or territory',
    regions: [
      'Alberta', 'British Columbia', 'Manitoba', 'New Brunswick', 'Newfoundland and Labrador',
      'Northwest Territories', 'Nova Scotia', 'Nunavut', 'Ontario', 'Prince Edward Island', 'Quebec',
      'Saskatchewan', 'Yukon',
    ],
  },
  AU: {
    label: 'State or territory',
    regions: [
      'Australian Capital Territory', 'New South Wales', 'Northern Territory', 'Queensland',
      'South Australia', 'Tasmania', 'Victoria', 'Western Australia',
    ],
  },
}

/** "São Paulo" → "sao-paulo". Null when nothing usable remains. */
export function locationSlug(value: string | null | undefined): string | null {
  if (!value) return null
  const slug = value
    .trim()
    .normalize('NFD')
    .replace(/\p{Mn}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || null
}

export interface GroupLocationFields {
  city?: string | null
  region?: string | null
  countryCode?: string | null
}

/** "Portland, Oregon, United States"; whatever parts exist, in that order. */
export function formatLocation(loc: GroupLocationFields): string {
  return [loc.city, loc.region, loc.countryCode ? countryName(loc.countryCode) : null]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(', ')
}

/** Shape of GET /api/groups/locations. */
export interface LocationCity {
  name: string
  slug: string
  count: number
}
export interface LocationRegion extends LocationCity {
  cities: LocationCity[]
}
export interface LocationCountry {
  countryCode: string
  slug: string
  count: number
  regions: LocationRegion[]
  cities: LocationCity[]
}

export const SESSIONS_PATH = '/sessions'

/**
 * Link to the most specific location page a group belongs to, or null when its location is
 * incomplete (no country or no city) and it isn't on any.
 */
export function groupLocationPath(loc: GroupLocationFields): string | null {
  const country = loc.countryCode?.toLowerCase()
  const city = locationSlug(loc.city)
  if (!country || !city) return null
  const region = locationSlug(loc.region)
  return region ? `${SESSIONS_PATH}/${country}/${region}/${city}` : `${SESSIONS_PATH}/${country}/${city}`
}

export interface ResolvedLocation {
  country: LocationCountry
  region?: LocationRegion
  city?: LocationCity
  /** Breadcrumb trail below /sessions, most general first. */
  trail: Array<{ name: string; path: string }>
  /** Query for GET /api/groups/by-location. */
  query: { country: string; region?: string; city?: string; regionless?: boolean }
  /** "Portland, Oregon, United States". */
  label: string
  /** Child pages to link to: regions and region-less cities for a country, cities for a region. */
  children: Array<{ name: string; path: string; count: number }>
  count: number
}

/**
 * Resolves /sessions/{country}/{a}/{b} against the location tree. A two-segment path is a region
 * when the country has a region with that slug, otherwise a city without a region (the same rule
 * GroupLocation.HubPaths uses to decide which pages exist). Null when nothing matches.
 */
export function resolveLocation(tree: LocationCountry[], segments: string[]): ResolvedLocation | null {
  const [countrySlug, second, third] = segments.map((s) => s.toLowerCase())
  const country = tree.find((c) => c.slug === countrySlug)
  if (!country || segments.length > 3) return null

  const countryLabel = countryName(country.countryCode)
  const countryPath = `${SESSIONS_PATH}/${country.slug}`
  const trail = [{ name: countryLabel, path: countryPath }]

  if (!second) {
    return {
      country,
      trail,
      query: { country: country.slug },
      label: countryLabel,
      children: [
        ...country.regions.map((r) => ({ name: r.name, path: `${countryPath}/${r.slug}`, count: r.count })),
        ...country.cities
          .filter((c) => !country.regions.some((r) => r.slug === c.slug))
          .map((c) => ({ name: c.name, path: `${countryPath}/${c.slug}`, count: c.count })),
      ],
      count: country.count,
    }
  }

  const region = country.regions.find((r) => r.slug === second)
  if (region) {
    const regionPath = `${countryPath}/${region.slug}`
    const regionTrail = [...trail, { name: region.name, path: regionPath }]
    if (!third) {
      return {
        country,
        region,
        trail: regionTrail,
        query: { country: country.slug, region: region.slug },
        label: `${region.name}, ${countryLabel}`,
        children: region.cities.map((c) => ({ name: c.name, path: `${regionPath}/${c.slug}`, count: c.count })),
        count: region.count,
      }
    }
    const city = region.cities.find((c) => c.slug === third)
    if (!city) return null
    return {
      country,
      region,
      city,
      trail: [...regionTrail, { name: city.name, path: `${regionPath}/${city.slug}` }],
      query: { country: country.slug, region: region.slug, city: city.slug },
      label: `${city.name}, ${region.name}, ${countryLabel}`,
      children: [],
      count: city.count,
    }
  }

  const city = third ? undefined : country.cities.find((c) => c.slug === second)
  if (!city) return null
  return {
    country,
    city,
    trail: [...trail, { name: city.name, path: `${countryPath}/${city.slug}` }],
    // regionless: a same-named city under a region elsewhere in the country has its own page.
    query: { country: country.slug, city: city.slug, regionless: true },
    label: `${city.name}, ${countryLabel}`,
    children: [],
    count: city.count,
  }
}

export interface LocationMeta {
  title: string
  description: string
  heading: string
  canonicalPath: string
  jsonLd: JsonLd
}

const breadcrumbs = (items: Array<{ name: string; path: string }>): Record<string, unknown> => ({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: items.map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: `${SITE_ORIGIN}${c.path}` })),
})

export const SESSIONS_INDEX_META: LocationMeta = {
  title: 'Traditional Music Sessions by Location',
  description:
    'Find traditional Irish and folk music sessions near you, by country, region, and city, with meeting times, shared tune lists, and set lists.',
  heading: 'Sessions by Location',
  canonicalPath: SESSIONS_PATH,
  jsonLd: [
    { '@context': 'https://schema.org', '@type': 'CollectionPage', name: 'Traditional Music Sessions by Location', url: `${SITE_ORIGIN}${SESSIONS_PATH}` },
    breadcrumbs([{ name: 'Sessions', path: SESSIONS_PATH }]),
  ],
}

export function locationMeta(loc: ResolvedLocation): LocationMeta {
  const place = loc.label
  const path = loc.trail[loc.trail.length - 1].path
  const groups = `${loc.count} session ${loc.count === 1 ? 'group' : 'groups'}`
  return {
    title: `Traditional Music Sessions in ${place}`,
    description: `Find traditional Irish and folk music sessions in ${place}: ${groups} with meeting times, shared tune lists, and set lists.`,
    heading: `Sessions in ${loc.trail[loc.trail.length - 1].name}`,
    canonicalPath: path,
    jsonLd: [
      { '@context': 'https://schema.org', '@type': 'CollectionPage', name: `Traditional Music Sessions in ${place}`, url: `${SITE_ORIGIN}${path}` },
      breadcrumbs([{ name: 'Sessions', path: SESSIONS_PATH }, ...loc.trail]),
    ],
  }
}

import { describe, it, expect } from 'vitest'
import {
  COUNTRY_CODES,
  REGION_OPTIONS,
  countryName,
  formatLocation,
  groupLocationPath,
  locationMeta,
  locationSlug,
  resolveLocation,
  type LocationCountry,
} from './locations'

describe('locationSlug', () => {
  // Same vectors as tests/SessionApp.Api.UnitTests/Services/GroupLocationTests.cs.
  it.each([
    ['Portland', 'portland'],
    ['  New York City ', 'new-york-city'],
    ['São Paulo', 'sao-paulo'],
    ['Dún Laoghaire', 'dun-laoghaire'],
    ["St. John's", 'st-john-s'],
    ['County Clare', 'county-clare'],
    ['Zürich', 'zurich'],
  ])('%s → %s', (value, slug) => {
    expect(locationSlug(value)).toBe(slug)
  })

  it.each([null, '   ', '---'])('%s → null', (value) => {
    expect(locationSlug(value)).toBeNull()
  })
})

describe('countries and regions', () => {
  it('names countries in English and keeps codes unique and two-letter', () => {
    expect(countryName('ie')).toBe('Ireland')
    expect(countryName('US')).toBe('United States')
    expect(new Set(COUNTRY_CODES).size).toBe(COUNTRY_CODES.length)
    expect(COUNTRY_CODES.every((c) => /^[A-Z]{2}$/.test(c))).toBe(true)
    for (const code of Object.keys(REGION_OPTIONS)) expect(COUNTRY_CODES).toContain(code)
  })

  it('formats whatever location parts exist', () => {
    expect(formatLocation({ city: 'Ennis', region: 'Clare', countryCode: 'IE' })).toBe('Ennis, Clare, Ireland')
    expect(formatLocation({ city: 'Boston, MA' })).toBe('Boston, MA')
    expect(formatLocation({})).toBe('')
  })

  it('links a group to its most specific page, or nowhere when incomplete', () => {
    expect(groupLocationPath({ city: 'Portland', region: 'Oregon', countryCode: 'US' })).toBe('/sessions/us/oregon/portland')
    expect(groupLocationPath({ city: 'Galway', countryCode: 'IE' })).toBe('/sessions/ie/galway')
    expect(groupLocationPath({ city: 'Galway' })).toBeNull()
    expect(groupLocationPath({ countryCode: 'IE' })).toBeNull()
  })
})

describe('resolveLocation', () => {
  const tree: LocationCountry[] = [
    {
      countryCode: 'US',
      slug: 'us',
      count: 3,
      regions: [{ name: 'Oregon', slug: 'oregon', count: 2, cities: [{ name: 'Portland', slug: 'portland', count: 2 }] }],
      cities: [{ name: 'Oregon', slug: 'oregon', count: 1 }],
    },
    {
      countryCode: 'IE',
      slug: 'ie',
      count: 1,
      regions: [],
      cities: [{ name: 'Galway', slug: 'galway', count: 1 }],
    },
  ]

  it('resolves country, region, and city pages with breadcrumbs and queries', () => {
    const country = resolveLocation(tree, ['us'])!
    expect(country.label).toBe('United States')
    expect(country.children.map((c) => c.path)).toEqual(['/sessions/us/oregon'])

    const region = resolveLocation(tree, ['us', 'oregon'])!
    expect(region.query).toEqual({ country: 'us', region: 'oregon' })
    expect(region.children.map((c) => c.path)).toEqual(['/sessions/us/oregon/portland'])

    const city = resolveLocation(tree, ['US', 'Oregon', 'Portland'])!
    expect(city.label).toBe('Portland, Oregon, United States')
    expect(city.trail.map((t) => t.path)).toEqual(['/sessions/us', '/sessions/us/oregon', '/sessions/us/oregon/portland'])
  })

  it('treats a second segment as a region first, else a region-less city', () => {
    expect(resolveLocation(tree, ['us', 'oregon'])!.region?.slug).toBe('oregon')
    const galway = resolveLocation(tree, ['ie', 'galway'])!
    expect(galway.region).toBeUndefined()
    expect(galway.query).toEqual({ country: 'ie', city: 'galway', regionless: true })
  })

  it('returns null for places with no groups', () => {
    expect(resolveLocation(tree, ['fr'])).toBeNull()
    expect(resolveLocation(tree, ['us', 'maine'])).toBeNull()
    expect(resolveLocation(tree, ['us', 'oregon', 'salem'])).toBeNull()
    expect(resolveLocation(tree, ['ie', 'galway', 'x'])).toBeNull()
    expect(resolveLocation(tree, ['us', 'oregon', 'portland', 'x'])).toBeNull()
  })

  it('builds page meta from the resolved place', () => {
    const meta = locationMeta(resolveLocation(tree, ['us', 'oregon', 'portland'])!)
    expect(meta).toMatchObject({
      title: 'Traditional Music Sessions in Portland, Oregon, United States',
      heading: 'Sessions in Portland',
      canonicalPath: '/sessions/us/oregon/portland',
    })
    expect(meta.description).toContain('2 session groups')
  })
})

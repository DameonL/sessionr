import { describe, it, expect } from 'vitest'
import { TYPE_HUBS, keyHubMeta, keySlug, keySlugLabel, typeHubBySlug, typeHubForType, typeHubMeta, typeHubPath } from './tuneHubs'
import { TUNE_TYPES } from '../services/api'

describe('keySlug', () => {
  // Same vectors as tests/SessionApp.Api.UnitTests/Services/TuneHubSlugsTests.cs: both sides must agree.
  it.each([
    ['D', 'd-major'],
    ['Dmaj', 'd-major'],
    ['Em', 'e-minor'],
    ['Emin', 'e-minor'],
    ['E minor', 'e-minor'],
    ['Ador', 'a-dorian'],
    ['Amix', 'a-mixolydian'],
    ['Bm', 'b-minor'],
    ['Bb', 'b-flat-major'],
    ['F#min', 'f-sharp-minor'],
    ['Ebdor', 'e-flat-dorian'],
    ['Glyd', 'g-lydian'],
    ['Ephr', 'e-phrygian'],
    ['Bloc', 'b-locrian'],
    ['Aaeolian', 'a-minor'],
    [' g ', 'g-major'],
  ])('%s → %s', (key, slug) => {
    expect(keySlug(key)).toBe(slug)
  })

  it.each([null, '', 'HP', 'none', 'D exp _b', 'Dxyz'])('%s has no hub', (key) => {
    expect(keySlug(key)).toBeNull()
  })
})

describe('keySlugLabel', () => {
  it('formats slugs for display and rejects anything keySlug cannot produce', () => {
    expect(keySlugLabel('d-major')).toBe('D Major')
    expect(keySlugLabel('f-sharp-minor')).toBe('F♯ Minor')
    expect(keySlugLabel('b-flat-mixolydian')).toBe('B♭ Mixolydian')
    expect(keySlugLabel('h-major')).toBeNull()
    expect(keySlugLabel('d-bogus')).toBeNull()
    expect(keySlugLabel(undefined)).toBeNull()
  })
})

describe('type hubs', () => {
  it('covers every tune type except Other, with unique slugs', () => {
    expect(TYPE_HUBS.map((h) => h.type).sort()).toEqual(TUNE_TYPES.filter((t) => t !== 'Other').sort())
    expect(new Set(TYPE_HUBS.map((h) => h.slug)).size).toBe(TYPE_HUBS.length)
  })

  it('looks hubs up by slug and by type', () => {
    expect(typeHubBySlug('Slip-Jigs')?.type).toBe('SlipJig')
    expect(typeHubBySlug('other')).toBeUndefined()
    expect(typeHubForType('Reel')?.slug).toBe('reels')
    expect(typeHubForType('Other')).toBeUndefined()
  })

  it('builds canonical paths, titles, and breadcrumbs', () => {
    const reels = typeHubBySlug('reels')!
    expect(typeHubPath(reels, 'd-major')).toBe('/tunes/type/reels/d-major')
    expect(typeHubMeta(reels)).toMatchObject({ canonicalPath: '/tunes/type/reels', heading: 'Traditional Reels' })
    const meta = keyHubMeta(reels, 'd-major', 'D Major')
    expect(meta.heading).toBe('Reels in D Major')
    const crumbs = (meta.jsonLd as Array<Record<string, unknown>>)[1].itemListElement as Array<Record<string, unknown>>
    expect(crumbs.map((c) => c.name)).toEqual(['Home', 'Tune Library', 'Reels', 'D Major'])
  })
})

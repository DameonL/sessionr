import { describe, it, expect } from 'vitest'
import { groupJsonLd, tuneJsonLd, breadcrumbList } from './structuredData'

const NOW = new Date('2026-12-09T12:00:00Z')
const group = { groupId: 'g1', name: 'Thursday Trad', description: 'Weekly session', city: 'Portland' }
const session = (id: string, iso: string, extra: Partial<{ isCancelled: boolean; location: string | null; title: string }> = {}) => ({
  groupSessionId: id,
  title: extra.title ?? 'Session',
  location: extra.location ?? null,
  startsAt: new Date(iso),
  notes: null,
  isCancelled: extra.isCancelled ?? false,
})

describe('groupJsonLd', () => {
  it('emits the group plus upcoming, non-cancelled sessions as Events in date order', () => {
    const ld = groupJsonLd(
      group,
      [
        session('late', '2026-12-20T19:00:00Z'),
        session('past', '2026-12-01T19:00:00Z'),
        session('cancelled', '2026-12-12T19:00:00Z', { isCancelled: true }),
        session('soon', '2026-12-11T19:00:00Z', { location: "Kells Pub" }),
      ],
      NOW,
    )
    expect(ld[0]['@type']).toBe('MusicGroup')
    const events = ld.slice(1)
    expect(events.map((e) => e.startDate)).toEqual(['2026-12-11T19:00:00.000Z', '2026-12-20T19:00:00.000Z'])
    expect(events[0]).toMatchObject({
      '@type': 'Event',
      name: 'Session — Thursday Trad',
      location: { '@type': 'Place', name: 'Kells Pub', address: { '@type': 'PostalAddress', addressLocality: 'Portland' } },
      organizer: { '@type': 'Organization', name: 'Thursday Trad', url: 'https://sessionr.org/group/g1' },
    })
    expect(events[1]).toMatchObject({ location: { name: 'Portland' } })
  })

  it('fills the event address from the structured location', () => {
    const [, event] = groupJsonLd({ ...group, region: 'Oregon', countryCode: 'US' }, [session('a', '2026-12-11T19:00:00Z')], NOW)
    expect((event.location as Record<string, unknown>).address).toEqual({
      '@type': 'PostalAddress', addressLocality: 'Portland', addressRegion: 'Oregon', addressCountry: 'US',
    })
  })

  it("doesn't repeat the group name when the session title already has it", () => {
    const [, event] = groupJsonLd(group, [session('a', '2026-12-11T19:00:00Z', { title: 'Thursday Trad Christmas Special' })], NOW)
    expect(event.name).toBe('Thursday Trad Christmas Special')
  })

  it('caps the number of events and omits address without a city', () => {
    const many = Array.from({ length: 15 }, (_, i) => session(`s${i}`, `2026-12-${String(10 + i).padStart(2, '0')}T19:00:00Z`))
    const ld = groupJsonLd({ ...group, city: null }, many, NOW)
    expect(ld).toHaveLength(11)
    expect((ld[1].location as Record<string, unknown>).address).toBeUndefined()
    expect(ld[0].location).toBeUndefined()
  })
})

describe('tuneJsonLd', () => {
  it('puts the type hub in the breadcrumb when the tune has one', () => {
    const [, crumbs] = tuneJsonLd({ tuneId: 't1', title: 'The Kesh', key: 'G', aliases: [], tuneType: 'Jig' }, 'Jig')
    const names = (crumbs.itemListElement as Array<Record<string, unknown>>).map((c) => c.item)
    expect(names).toEqual([
      'https://sessionr.org/',
      'https://sessionr.org/tunes',
      'https://sessionr.org/tunes/type/jigs',
      'https://sessionr.org/tunes/t1',
    ])
  })

  it('returns the composition and a Home › Tune Library › tune breadcrumb', () => {
    const [composition, crumbs] = tuneJsonLd({ tuneId: 't1', title: 'The Kesh', key: 'Gmaj', aliases: [] }, 'Jig')
    expect(composition).toMatchObject({ '@type': 'MusicComposition', name: 'The Kesh', musicalKey: 'Gmaj', url: 'https://sessionr.org/tunes/t1' })
    expect(composition.alternateName).toBeUndefined()
    expect(crumbs).toEqual(
      breadcrumbList([
        { name: 'Home', path: '/' },
        { name: 'Tune Library', path: '/tunes' },
        { name: 'The Kesh', path: '/tunes/t1' },
      ]),
    )
    expect((crumbs.itemListElement as Array<Record<string, unknown>>)[2]).toEqual({
      '@type': 'ListItem', position: 3, name: 'The Kesh', item: 'https://sessionr.org/tunes/t1',
    })
  })
})

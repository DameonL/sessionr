"use client";

import { useQuery } from '@tanstack/react-query'
import Link, { useParams } from '@/utils/routerCompat'
import { getGroupLocations, getGroupsByLocation } from '../services/api'
import { usePageMeta } from '../hooks/usePageMeta'
import {
  SESSIONS_INDEX_META,
  SESSIONS_PATH,
  countryName,
  locationMeta,
  resolveLocation,
} from '../seo/locations'
import { GroupLocationLabel } from '../components/GroupLocationLabel'
import { IconMapPin, IconUsers } from '../components/Icons'
import { Spinner } from '../components/Spinner'
import { NotFound } from './NotFound'

/**
 * Sessions by location: /sessions lists countries; /sessions/{country}[/{region}][/{city}] lists
 * the public groups there plus links one level down. Only places with at least one public group
 * exist (the tree comes from the groups themselves), so there are no empty pages to index.
 */
export function SessionsHubView() {
  const params = useParams<{ '*': string }>()
  const segments = (params['*'] ?? '').split('/').filter(Boolean)
  const isIndex = segments.length === 0

  const treeQuery = useQuery({
    queryKey: ['group-locations'],
    queryFn: getGroupLocations,
    staleTime: 10 * 60 * 1000,
  })
  const resolved = treeQuery.data && !isIndex ? resolveLocation(treeQuery.data, segments) : null

  const groupsQuery = useQuery({
    queryKey: ['groups-by-location', resolved?.query],
    queryFn: () => getGroupsByLocation(resolved!.query),
    enabled: !!resolved,
  })

  const meta = isIndex ? SESSIONS_INDEX_META : resolved ? locationMeta(resolved) : null
  usePageMeta(
    meta
      ? { title: meta.title, description: meta.description, canonicalPath: meta.canonicalPath, jsonLd: meta.jsonLd }
      : { title: 'Sessions by Location', canonicalPath: `${SESSIONS_PATH}/${segments.join('/')}` },
  )

  if (treeQuery.isPending) {
    return <section><div className="spinner-row"><Spinner /></div></section>
  }
  if (treeQuery.isError) {
    return <section><p className="error">Could not load session locations.</p></section>
  }
  if (!isIndex && !resolved) return <NotFound />

  const tree = treeQuery.data

  return (
    <section>
      <nav aria-label="Breadcrumb" className="tune-meta" style={{ marginBottom: '0.75rem', fontSize: '0.88rem' }}>
        <Link href="/groups" prefetch={false}>Groups</Link>
        {' › '}
        {isIndex ? <span>Sessions by location</span> : <Link href={SESSIONS_PATH} prefetch={false}>Sessions by location</Link>}
        {resolved?.trail.map((step, i) => (
          <span key={step.path}>
            {' › '}
            {i === resolved.trail.length - 1 ? <span>{step.name}</span> : <Link href={step.path} prefetch={false}>{step.name}</Link>}
          </span>
        ))}
      </nav>

      <div className="page-header">
        <div>
          <h1>
            <IconMapPin size={24} style={{ color: 'var(--accent)' }} />
            {meta!.heading}
          </h1>
          <p className="page-subtitle">
            {isIndex
              ? 'Find a traditional music session near you. Each group lists its meeting times, shared tune list, and set lists.'
              : `${resolved!.count} public session ${resolved!.count === 1 ? 'group' : 'groups'} in ${resolved!.label}, with meeting times, shared tune lists, and set lists.`}
          </p>
        </div>
      </div>

      {isIndex ? (
        tree.length === 0 ? (
          <p className="tune-meta italic">No public groups have added their location yet.</p>
        ) : (
          <ul className="group-list">
            {tree.map((country) => {
              const countryPath = `${SESSIONS_PATH}/${country.slug}`
              const places = [
                ...country.regions.map((r) => ({ name: r.name, path: `${countryPath}/${r.slug}` })),
                ...country.cities
                  .filter((c) => !country.regions.some((r) => r.slug === c.slug))
                  .map((c) => ({ name: c.name, path: `${countryPath}/${c.slug}` })),
              ]
              return (
                <li key={country.slug} className="group-card">
                  <div className="group-card-body">
                    <div className="group-card-header">
                      <Link href={countryPath} className="group-card-title" prefetch={false}>
                        {countryName(country.countryCode)}
                      </Link>
                    </div>
                    <div className="group-card-meta">
                      <span className="group-card-meta-item">
                        <IconUsers size={13} /> {country.count} {country.count === 1 ? 'group' : 'groups'}
                      </span>
                      {places.slice(0, 12).map((p) => (
                        <Link key={p.path} href={p.path} className="group-card-meta-item" prefetch={false}>
                          {p.name}
                        </Link>
                      ))}
                    </div>
                  </div>
                </li>
              )
            })}
          </ul>
        )
      ) : (
        <>
          {resolved!.children.length > 0 && (
            <nav aria-label={`Places in ${resolved!.label}`} style={{ marginBottom: '1rem' }}>
              <div className="chip-group">
                {resolved!.children.map((child) => (
                  <Link key={child.path} href={child.path} className="chip" prefetch={false}>
                    {child.name} <span className="tune-meta">({child.count})</span>
                  </Link>
                ))}
              </div>
            </nav>
          )}

          {groupsQuery.isPending ? (
            <div className="spinner-row"><Spinner /></div>
          ) : groupsQuery.isError ? (
            <p className="error">Could not load groups.</p>
          ) : (
            <ul className="group-list">
              {groupsQuery.data.map((g) => (
                <li key={g.groupId} className="group-card">
                  <div className="group-card-body">
                    <div className="group-card-header">
                      <Link href={`/group/${g.groupId}`} className="group-card-title" prefetch={false}>
                        {g.name}
                      </Link>
                    </div>
                    {g.description && <p className="group-card-desc">{g.description}</p>}
                    <div className="group-card-meta">
                      <GroupLocationLabel location={g} className="group-card-meta-item" />
                      <span className="group-card-meta-item">
                        <IconUsers size={13} /> {g.memberCount} {g.memberCount === 1 ? 'member' : 'members'}
                      </span>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}

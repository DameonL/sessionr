"use client";

import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import Link, { useParams, useSearchParams } from '@/utils/routerCompat'
import { browseTuneHub, getTuneHubs } from '../../services/api'
import { usePageMeta } from '../../hooks/usePageMeta'
import {
  MIN_INDEXABLE_KEY_HUB_TUNES,
  TYPE_HUBS,
  keyHubMeta,
  keySlugLabel,
  typeHubBySlug,
  typeHubMeta,
  typeHubPath,
} from '../../seo/tuneHubs'
import { NotFound } from '../NotFound'
import { TuneResultsList } from './TuneResultsList'

/**
 * Landing page for a tune type (/tunes/type/reels) or a type in one key (/tunes/type/reels/d-major).
 * Indexable counterparts to the library's filtered search, which stays noindex: each has its own
 * title, intro, and crawlable links to sibling types and keys.
 */
export function TuneHubView() {
  const { typeSlug, keySlug } = useParams<{ typeSlug: string; keySlug?: string }>()
  const searchParams = useSearchParams()
  const rawPage = Number(searchParams.get('page') ?? '1')
  const startPage = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1

  const hub = typeHubBySlug(typeSlug)
  const keyLabel = keySlug ? keySlugLabel(keySlug) : null
  const isValid = !!hub && (!keySlug || !!keyLabel)

  const tunesQuery = useInfiniteQuery({
    queryKey: ['tune-hub', hub?.type, keySlug ?? null, startPage],
    queryFn: ({ pageParam }) => browseTuneHub(hub!.type, keySlug ?? null, pageParam, 20),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    initialPageParam: startPage,
    enabled: isValid,
  })

  const facetsQuery = useQuery({
    queryKey: ['tune-hubs'],
    queryFn: getTuneHubs,
    staleTime: 60 * 60 * 1000,
    enabled: isValid,
  })

  const total = tunesQuery.data?.pages[0]?.totalCount
  const meta = hub ? (keySlug && keyLabel ? keyHubMeta(hub, keySlug, keyLabel) : typeHubMeta(hub)) : null
  const basePath = meta?.canonicalPath ?? '/tunes'
  // Thin pages (a key with only a handful of tunes) stay reachable but out of the index.
  const isThin = total !== undefined && (total === 0 || (!!keySlug && total < MIN_INDEXABLE_KEY_HUB_TUNES))
  usePageMeta(
    meta
      ? {
          title: `${meta.title}${startPage > 1 ? ` (Page ${startPage})` : ''}`,
          description: meta.description,
          canonicalPath: startPage > 1 ? `${basePath}?page=${startPage}` : basePath,
          robots: isThin ? 'noindex, follow' : 'index, follow',
          jsonLd: meta.jsonLd,
        }
      : { title: 'Page not found', robots: 'noindex, nofollow' },
  )

  if (!isValid || !hub || !meta) return <NotFound />

  const typeFacet = facetsQuery.data?.find((f) => f.typeSlug === hub.slug)
  const keyLinks = (typeFacet?.keys ?? []).filter((k) => k.keySlug !== keySlug && keySlugLabel(k.keySlug)).slice(0, 24)
  const pages = tunesQuery.data?.pages ?? []
  const lastLoadedPage = pages[pages.length - 1]?.page ?? startPage

  return (
    <section>
      <nav aria-label="Breadcrumb" className="tune-meta" style={{ marginBottom: '0.75rem', fontSize: '0.88rem' }}>
        <Link href="/tunes" prefetch={false}>Tune Library</Link>
        {' › '}
        {keySlug ? (
          <>
            <Link href={typeHubPath(hub)} prefetch={false}>{hub.label}</Link>
            {' › '}
            <span>{keyLabel}</span>
          </>
        ) : (
          <span>{hub.label}</span>
        )}
      </nav>

      <div className="page-header">
        <div>
          <h1>{meta.heading}</h1>
          <p className="page-subtitle">
            {keySlug
              ? `${hub.label} in ${keyLabel}${total !== undefined ? `: ${total.toLocaleString()} ${total === 1 ? 'tune' : 'tunes'}` : ''}, most-played first. ${hub.blurb}`
              : `${hub.blurb}${total !== undefined ? ` ${total.toLocaleString()} ${hub.label.toLowerCase()} in the library, most-played first.` : ''}`}
          </p>
        </div>
      </div>

      {keyLinks.length > 0 && (
        <nav aria-label={`${hub.label} by key`} style={{ marginBottom: '1rem' }}>
          <p className="tune-meta" style={{ margin: '0 0 0.4rem' }}>
            {keySlug ? `${hub.label} in other keys` : `${hub.label} by key`}
          </p>
          <div className="chip-group">
            {keyLinks.map((k) => (
              <Link key={k.keySlug} href={typeHubPath(hub, k.keySlug)} className="chip" prefetch={false}>
                {keySlugLabel(k.keySlug)} <span className="tune-meta">({k.count})</span>
              </Link>
            ))}
          </div>
        </nav>
      )}

      <TuneResultsList
        tunes={pages.flatMap((p) => p.items)}
        isLoading={tunesQuery.isLoading}
        isError={tunesQuery.isError}
        error={tunesQuery.error}
        hasMore={tunesQuery.hasNextPage}
        isFetchingMore={tunesQuery.isFetchingNextPage}
        onLoadMore={() => tunesQuery.fetchNextPage()}
        showRepertoireCount
      />
      {(startPage > 1 || tunesQuery.hasNextPage) && (
        <nav className="pagination-nav" aria-label={`${meta.heading} pagination`}>
          {startPage > 1 ? (
            <Link href={startPage === 2 ? basePath : `${basePath}?page=${startPage - 1}`} prefetch={false}>
              ← Previous page
            </Link>
          ) : (
            <span />
          )}
          {tunesQuery.hasNextPage && (
            <Link href={`${basePath}?page=${lastLoadedPage + 1}`} prefetch={false}>
              Page {lastLoadedPage + 1} →
            </Link>
          )}
        </nav>
      )}

      <nav aria-label="Other tune types" style={{ marginTop: '1.5rem' }}>
        <p className="tune-meta" style={{ margin: '0 0 0.4rem' }}>Other tune types</p>
        <div className="chip-group">
          {TYPE_HUBS.filter((t) => t.slug !== hub.slug || !!keySlug).map((t) => (
            <Link key={t.slug} href={typeHubPath(t)} className="chip" prefetch={false}>
              {t.label}
            </Link>
          ))}
        </div>
      </nav>
    </section>
  )
}

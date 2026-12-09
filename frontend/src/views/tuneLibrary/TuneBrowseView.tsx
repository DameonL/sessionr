"use client";

import { useInfiniteQuery } from '@tanstack/react-query'
import Link, { useSearchParams } from '@/utils/routerCompat'
import { searchTunes } from '../../services/api'
import { usePageMeta, SITE_ORIGIN } from '../../hooks/usePageMeta'
import { STATIC_PAGES } from '../../seo/staticPages'
import { TuneResultsList } from './TuneResultsList'

/** Browse the whole tune library, ordered by popularity or recency. */
export function TuneBrowseView({ sort }: { sort: 'popular' | 'newest' }) {
  const searchParams = useSearchParams()
  const rawPage = Number(searchParams.get('page') ?? '1')
  const startPage = Number.isFinite(rawPage) && rawPage >= 1 ? Math.floor(rawPage) : 1

  const basePath = sort === 'popular' ? '/tunes/popular' : '/tunes/newest'
  const canonicalPath = startPage > 1 ? `${basePath}?page=${startPage}` : basePath

  const baseMeta = STATIC_PAGES[basePath].meta
  const title = `${baseMeta.title}${startPage > 1 ? ` (Page ${startPage})` : ''}`
  usePageMeta({
    ...baseMeta,
    title,
    canonicalPath,
    jsonLd: { ...baseMeta.jsonLd, name: title, url: `${SITE_ORIGIN}${canonicalPath}` },
  })

  const libraryQuery = useInfiniteQuery({
    queryKey: ['tune-library', sort, startPage],
    queryFn: ({ pageParam }) => searchTunes('', '', sort, pageParam, 20),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    initialPageParam: startPage,
  })

  const pages = libraryQuery.data?.pages ?? []
  const allTunes = pages.flatMap((p) => p.items)
  const lastLoadedPage = pages[pages.length - 1]?.page ?? startPage

  return (
    <>
      <TuneResultsList
        tunes={allTunes}
        isLoading={libraryQuery.isLoading}
        isError={libraryQuery.isError}
        error={libraryQuery.error}
        hasMore={libraryQuery.hasNextPage}
        isFetchingMore={libraryQuery.isFetchingNextPage}
        onLoadMore={() => libraryQuery.fetchNextPage()}
        showRepertoireCount={sort === 'popular'}
      />
      {(startPage > 1 || libraryQuery.hasNextPage) && (
        <nav className="pagination-nav" aria-label="Tune library pagination">
          {startPage > 1 ? (
            <Link href={startPage === 2 ? basePath : `${basePath}?page=${startPage - 1}`} prefetch={false}>
              ← Previous page
            </Link>
          ) : (
            <span />
          )}
          {libraryQuery.hasNextPage && (
            <Link href={`${basePath}?page=${lastLoadedPage + 1}`} prefetch={false}>
              Page {lastLoadedPage + 1} →
            </Link>
          )}
        </nav>
      )}
    </>
  )
}

"use client";

import { useEffect, useState } from 'react'
import { useInfiniteQuery } from '@tanstack/react-query'
import Link from '@/utils/routerCompat'
import { searchTunes, formatTuneType, TUNE_TYPES } from '../../services/api'
import { useQueryFilters } from '../../hooks/useQueryFilters'
import { usePageMeta } from '../../hooks/usePageMeta'
import { STATIC_PAGES } from '../../seo/staticPages'
import { TYPE_HUBS, typeHubPath } from '../../seo/tuneHubs'
import { TuneResultsList } from './TuneResultsList'
import { IconFlame, IconMic, IconSearch, IconSparkles, IconX } from '../../components/Icons'

/** Search the tune library by name/alternate name, optionally filtered by type. */
export function TuneSearchView() {
  const { searchParams, setParams } = useQueryFilters()

  // The URL holds the *submitted* search, so the view is bookmarkable and
  // restored on back/forward. Inputs below are the form draft.
  const submittedSearch = searchParams.get('q') ?? ''
  const submittedType = searchParams.get('type') ?? ''

  const [searchInput, setSearchInput] = useState(submittedSearch)
  const [filterTypeInput, setFilterTypeInput] = useState(submittedType)

  // Re-sync the draft inputs when the URL changes via back/forward or a bookmark.
  useEffect(() => setSearchInput(submittedSearch), [submittedSearch])
  useEffect(() => setFilterTypeInput(submittedType), [submittedType])

  const hasSearchQuery = submittedSearch.length > 0 || submittedType !== ''

  const libraryMeta = STATIC_PAGES['/tunes'].meta
  usePageMeta({
    ...libraryMeta,
    title: hasSearchQuery
      ? `Tune Search${submittedSearch ? `: ${submittedSearch}` : ''}${submittedType ? ` (${formatTuneType(submittedType)})` : ''}`
      : libraryMeta.title,
    robots: hasSearchQuery ? 'noindex, follow' : 'index, follow',
    jsonLd: hasSearchQuery ? null : libraryMeta.jsonLd,
  })

  const libraryQuery = useInfiniteQuery({
    queryKey: ['tune-library', 'search', submittedSearch, submittedType],
    queryFn: ({ pageParam = 1 }) => searchTunes(submittedSearch, submittedType, 'alphabetical', pageParam, 20),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    initialPageParam: 1,
    enabled: hasSearchQuery,
  })

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    // Blur the focused input so mobile dismisses the on-screen keyboard on search.
    ;(document.activeElement as HTMLElement | null)?.blur()
    setParams({ q: searchInput.trim(), type: filterTypeInput })
  }

  const allTunes = libraryQuery.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <>
      <form onSubmit={handleSearchSubmit} className="filter-bar">
        <label className="filter-bar-search">
          Search by name
          <input
            type="search"
            placeholder="Type tune name or alternate name…"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </label>
        <label className="filter-bar-field">
          Filter by type
          <select value={filterTypeInput} onChange={(e) => setFilterTypeInput(e.target.value)}>
            <option value="">All types</option>
            {TUNE_TYPES.map((type) => (
              <option key={type} value={type}>
                {formatTuneType(type)}
              </option>
            ))}
          </select>
        </label>
        <div className="filter-bar-actions">
          <button type="submit" className="primary">
            <IconSearch size={15} />
            Search
          </button>
          {(hasSearchQuery || searchInput || filterTypeInput) && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setSearchInput('')
                setFilterTypeInput('')
                setParams({ q: '', type: '' })
              }}
            >
              <IconX size={15} />
              Clear
            </button>
          )}
        </div>
      </form>

      {!hasSearchQuery ? (
        <div className="card" style={{ padding: '2rem 1.5rem', textAlign: 'center', marginTop: '1rem' }}>
          <p style={{ fontSize: '0.98rem', margin: '0 0 1.25rem', color: 'var(--muted)' }}>
            Search for a tune above by name or alternate name, or explore the library:
          </p>
          <div style={{ display: 'flex', justifyContent: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <Link href="/tunes/popular" className="btn primary" prefetch={false}>
              <IconFlame size={15} />
              Most Popular Tunes
            </Link>
            <Link href="/tunes/newest" className="btn" prefetch={false}>
              <IconSparkles size={15} />
              Newest Tunes
            </Link>
            <Link href="/identify" className="btn" prefetch={false}>
              <IconMic size={15} />
              Identify by Mic
            </Link>
          </div>
          <div className="chip-group" style={{ justifyContent: 'center', marginTop: '1.25rem' }}>
            {/* Landing pages rather than ?type= searches: those are noindex, these are crawlable. */}
            {TYPE_HUBS.map((hub) => (
              <Link key={hub.slug} href={typeHubPath(hub)} className="chip" prefetch={false}>
                {hub.label}
              </Link>
            ))}
          </div>
        </div>
      ) : (
        <TuneResultsList
          tunes={allTunes}
          isLoading={libraryQuery.isLoading}
          isError={libraryQuery.isError}
          error={libraryQuery.error}
          hasMore={libraryQuery.hasNextPage}
          isFetchingMore={libraryQuery.isFetchingNextPage}
          onLoadMore={() => libraryQuery.fetchNextPage()}
        />
      )}
    </>
  )
}

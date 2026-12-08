"use client";

import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import {
  TUNE_STATUSES,
  TUNE_TYPES,
  formatTuneType,
  getRepertoireItem,
  getRepertoireList,
  getRepertoireTuneIds,
  getTuneDetails,
  searchTunes,
  type RepertoireListItem,
  type TuneSummary,
} from '../../../services/api'
import { titleSortKey } from '../../../services/titleSort'
import { currentUserId, useAuthStatus, useSignal } from '../../../state/appState'
import { usePageMeta, SITE_ORIGIN } from '../../../hooks/usePageMeta'
import { useQueryFilters } from '../../../hooks/useQueryFilters'
import { InfiniteScrollSentinel } from '../../../components/InfiniteScrollSentinel'
import { Spinner } from '../../../components/Spinner'
import { IconCheck, IconSearch, IconX } from '../../../components/Icons'

const FretboardTrainer = lazy(() =>
  import('../../../components/FretboardTrainer').then((m) => ({ default: m.FretboardTrainer })),
)

type PickerSource = 'repertoire' | 'library'
type RepertoireSortField = 'title' | 'tuneType' | 'key' | 'status'
type SortDirection = 'asc' | 'desc'
type LibrarySort = 'popular' | 'alphabetical' | 'newest'

const COMMON_LIBRARY_KEYS = [
  'A', 'Ador', 'Am', 'Amix',
  'Bdor', 'Bm', 'Bb',
  'C', 'Cdor',
  'D', 'Ddor', 'Dm', 'Dmix',
  'E', 'Edor', 'Em', 'Emix',
  'F', 'F#m',
  'G', 'Gdor', 'Gm', 'Gmix',
]

function getRepertoireSortKey(item: RepertoireListItem, field: RepertoireSortField): string {
  return field === 'title' ? titleSortKey(item.title) : (item[field] || '').toLowerCase()
}

export default function FretboardPage() {
  const userId = useSignal(currentUserId)
  const status = useAuthStatus()
  const { searchParams, setParams } = useQueryFilters()

  const paramUserTuneId = searchParams.get('userTuneId')
  const paramTuneId = searchParams.get('tuneId')
  const urlSource = searchParams.get('source')

  const [selectedUserTuneId, setSelectedUserTuneId] = useState<string | null>(null)
  const [selectedLibraryTune, setSelectedLibraryTune] = useState<TuneSummary | null>(null)

  const source: PickerSource =
    userId && urlSource !== 'library' ? 'repertoire' : 'library'

  usePageMeta({
    title: 'Fretboard & Hand-Position Mapper',
    description:
      'Map traditional tunes onto fiddle, mandolin, tenor banjo, Irish bouzouki, or guitar fretboards and discover where hand shifts beat high-note reaches.',
    canonicalPath: '/practice/fretboard',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'sessionr Fretboard Mapper',
      url: `${SITE_ORIGIN}/practice/fretboard`,
      applicationCategory: 'MusicApplication',
      operatingSystem: 'Any',
    },
  })

  if (status === 'pending' && !!userId) {
    return <div className="spinner-row"><Spinner /></div>
  }

  const activeUserTuneId = selectedUserTuneId ?? (userId ? paramUserTuneId : null)
  const activeTuneId = selectedLibraryTune?.tuneId ?? (!activeUserTuneId ? paramTuneId : null)

  function clearSelection() {
    setSelectedUserTuneId(null)
    setSelectedLibraryTune(null)
    if (paramUserTuneId || paramTuneId) {
      setParams({ userTuneId: '', tuneId: '' })
    }
  }

  function switchSource(next: PickerSource) {
    setParams({
      source: next === 'library' && userId ? 'library' : '',
      q: '',
      type: '',
      key: '',
      status: '',
      sort: '',
      dir: '',
    })
  }

  if (activeUserTuneId) {
    return (
      <div>
        <div className="detail-controls" style={{ marginBottom: '1rem' }}>
          <button type="button" onClick={clearSelection}>← Choose another tune</button>
        </div>
        <RepertoireFretboardLoader userTuneId={activeUserTuneId} />
      </div>
    )
  }

  if (activeTuneId) {
    return (
      <div>
        <div className="detail-controls" style={{ marginBottom: '1rem' }}>
          <button type="button" onClick={clearSelection}>← Choose another tune</button>
        </div>
        <PublicFretboardLoader tuneId={activeTuneId} initialSummary={selectedLibraryTune} />
      </div>
    )
  }

  return (
    <div>
      <p className="tune-meta" style={{ marginBottom: '1rem' }}>
        Pick a tune, your stringed instrument, tuning, and how many fingers you use to map the
        melody to the neck and spot where shifting your hand beats reaching for high notes.
      </p>

      {userId && (
        <div className="detail-controls" style={{ marginBottom: '1rem' }}>
          <button
            type="button"
            className={source === 'repertoire' ? 'toggled' : ''}
            onClick={() => switchSource('repertoire')}
          >
            My Repertoire
          </button>
          <button
            type="button"
            className={source === 'library' ? 'toggled' : ''}
            onClick={() => switchSource('library')}
          >
            Tune Library
          </button>
        </div>
      )}

      {userId && source === 'repertoire' ? (
        <RepertoirePicker userId={userId} onPick={(item) => setSelectedUserTuneId(item.userTuneId)} />
      ) : (
        <PublicTunePicker userId={userId} onPick={(tune) => setSelectedLibraryTune(tune)} />
      )}
    </div>
  )
}

function RepertoirePicker({
  userId,
  onPick,
}: {
  userId: string
  onPick: (item: RepertoireListItem) => void
}) {
  const { searchParams, setParams } = useQueryFilters()
  const search = searchParams.get('q') ?? ''
  const filterType = searchParams.get('type') ?? ''
  const filterKey = searchParams.get('key') ?? ''
  const filterStatus = searchParams.get('status') ?? ''
  const sortField = (searchParams.get('sort') as RepertoireSortField) || 'title'
  const sortDirection = (searchParams.get('dir') as SortDirection) || 'asc'

  const repertoireQuery = useInfiniteQuery({
    queryKey: ['repertoire', userId, search, filterType, filterStatus],
    queryFn: ({ pageParam = 1 }) =>
      getRepertoireList(search, filterType, filterStatus, pageParam as number, 20),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    initialPageParam: 1,
  })

  const allRepertoireItems = repertoireQuery.data?.pages.flatMap((p) => p.items) ?? []

  const availableKeys = useMemo(
    () => [...new Set(allRepertoireItems.map((item) => item.key).filter(Boolean))].sort(),
    [allRepertoireItems],
  )

  const filteredItems = useMemo(() => {
    return allRepertoireItems
      .filter((item) => {
        if (filterKey && item.key !== filterKey) return false
        return true
      })
      .sort((a, b) => {
        const left = getRepertoireSortKey(a, sortField)
        const right = getRepertoireSortKey(b, sortField)
        if (left === right) return titleSortKey(a.title).localeCompare(titleSortKey(b.title))
        const result = left < right ? -1 : 1
        return sortDirection === 'asc' ? result : -result
      })
  }, [allRepertoireItems, filterKey, sortField, sortDirection])

  const hasFilters = Boolean(search || filterType || filterKey || filterStatus)

  return (
    <div>
      <div className="detail-controls">
        <input
          className="search-box"
          type="search"
          placeholder="Search tunes… (title, type, or key)"
          value={search}
          onChange={(e) => setParams({ q: e.target.value })}
        />
      </div>

      <div className="detail-controls">
        <label>
          Filter by type
          <select value={filterType} onChange={(e) => setParams({ type: e.target.value })}>
            <option value="">All types</option>
            {TUNE_TYPES.map((type) => (
              <option key={type} value={type}>
                {formatTuneType(type)}
              </option>
            ))}
          </select>
        </label>
        <label>
          Filter by key
          <select value={filterKey} onChange={(e) => setParams({ key: e.target.value })}>
            <option value="">All keys</option>
            {availableKeys.map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </label>
        <label>
          Filter by status
          <select value={filterStatus} onChange={(e) => setParams({ status: e.target.value })}>
            <option value="">All statuses</option>
            {TUNE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label>
          Sort by
          <select value={sortField} onChange={(e) => setParams({ sort: e.target.value })}>
            <option value="title">Title</option>
            <option value="tuneType">Type</option>
            <option value="key">Key</option>
            <option value="status">Status</option>
          </select>
        </label>
        <label>
          Direction
          <select value={sortDirection} onChange={(e) => setParams({ dir: e.target.value })}>
            <option value="asc">Ascending</option>
            <option value="desc">Descending</option>
          </select>
        </label>
        {hasFilters && (
          <button
            type="button"
            className="secondary"
            onClick={() => setParams({ q: '', type: '', key: '', status: '' })}
          >
            <IconX size={14} /> Clear filters
          </button>
        )}
      </div>

      {repertoireQuery.isPending && <div className="spinner-row"><Spinner /></div>}
      {repertoireQuery.isError && <p className="error">Could not load your tunebook.</p>}

      <ul className="tune-list">
        {filteredItems.map((r) => (
          <li key={r.userTuneId} className="card">
            <button type="button" className="tune-row" onClick={() => onPick(r)}>
              <span className="tune-title">{r.title}</span>
              <span className="tune-meta">
                {formatTuneType(r.tuneType)} · {r.key}
              </span>
              <span className={`badge badge-${r.status.toLowerCase()}`}>{r.status}</span>
            </button>
          </li>
        ))}
      </ul>

      <InfiniteScrollSentinel
        hasMore={repertoireQuery.hasNextPage}
        isLoadingMore={repertoireQuery.isFetchingNextPage}
        onLoadMore={() => repertoireQuery.fetchNextPage()}
      />

      {!repertoireQuery.isPending && filteredItems.length === 0 && (
        <p className="tune-meta">
          {hasFilters
            ? 'No tunes match.'
            : 'Your tunebook is empty — switch to Tune Library above or add some tunes first.'}
        </p>
      )}
    </div>
  )
}

function PublicTunePicker({
  userId,
  onPick,
}: {
  userId: string | null
  onPick: (tune: TuneSummary) => void
}) {
  const { searchParams, setParams } = useQueryFilters()
  const submittedSearch = searchParams.get('q') ?? ''
  const filterType = searchParams.get('type') ?? ''
  const filterKey = searchParams.get('key') ?? ''
  const rawSort = searchParams.get('sort')
  const sort: LibrarySort =
    rawSort === 'alphabetical' || rawSort === 'newest' || rawSort === 'popular'
      ? rawSort
      : 'popular'

  const [searchInput, setSearchInput] = useState(submittedSearch)
  useEffect(() => setSearchInput(submittedSearch), [submittedSearch])

  const tunesQuery = useInfiniteQuery({
    queryKey: ['tune-library', 'fretboard', submittedSearch, filterType, filterKey, sort],
    queryFn: ({ pageParam = 1 }) => searchTunes(submittedSearch, filterType, sort, pageParam, 20, filterKey),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    initialPageParam: 1,
  })

  const repertoireIdsQuery = useQuery({
    queryKey: ['repertoire-tune-ids', userId],
    queryFn: getRepertoireTuneIds,
    enabled: !!userId,
  })
  const ownedTuneIds = new Set(repertoireIdsQuery.data ?? [])

  const tunes = tunesQuery.data?.pages.flatMap((p) => p.items) ?? []

  const keyOptions = useMemo(() => {
    const keys = new Set(COMMON_LIBRARY_KEYS)
    if (filterKey) keys.add(filterKey)
    for (const t of tunes) {
      if (t.key) keys.add(t.key)
    }
    return [...keys].sort()
  }, [tunes, filterKey])

  const hasFilters = Boolean(submittedSearch || searchInput || filterType || filterKey)

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          ;(document.activeElement as HTMLElement | null)?.blur()
          setParams({ q: searchInput.trim() })
        }}
        className="filter-bar"
      >
        <label className="filter-bar-search">
          Search tunes
          <input
            type="search"
            placeholder="Search by name or alternate name…"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value)
              if (!e.target.value && submittedSearch) setParams({ q: '' })
            }}
          />
        </label>
        <label className="filter-bar-field">
          Type
          <select value={filterType} onChange={(e) => setParams({ type: e.target.value })}>
            <option value="">All types</option>
            {TUNE_TYPES.map((type) => (
              <option key={type} value={type}>
                {formatTuneType(type)}
              </option>
            ))}
          </select>
        </label>
        <label className="filter-bar-field">
          Key
          <select value={filterKey} onChange={(e) => setParams({ key: e.target.value })}>
            <option value="">All keys</option>
            {keyOptions.map((key) => (
              <option key={key} value={key}>
                {key}
              </option>
            ))}
          </select>
        </label>
        <label className="filter-bar-field">
          Sort by
          <select value={sort} onChange={(e) => setParams({ sort: e.target.value })}>
            <option value="popular">Most Popular</option>
            <option value="alphabetical">Title (A–Z)</option>
            <option value="newest">Newest</option>
          </select>
        </label>
        <div className="filter-bar-actions">
          <button type="submit" className="primary">
            <IconSearch size={15} /> Search
          </button>
          {hasFilters && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setSearchInput('')
                setParams({ q: '', type: '', key: '' })
              }}
            >
              <IconX size={15} /> Clear
            </button>
          )}
        </div>
      </form>

      {tunesQuery.isLoading && <div className="spinner-row"><Spinner /></div>}
      {tunesQuery.isError && <p className="error">Could not load tunes.</p>}

      <ul className="tune-list">
        {tunes.map((t) => (
          <li key={t.tuneId} className="card">
            <button type="button" className="tune-row" onClick={() => onPick(t)}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <span className="tune-title" style={{ display: 'block' }}>{t.title}</span>
                {t.repertoireCount > 0 && (
                  <span className="tune-meta" style={{ fontSize: '0.8rem' }}>
                    {t.repertoireCount} {t.repertoireCount === 1 ? 'player' : 'players'}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {ownedTuneIds.has(t.tuneId) && (
                  <span className="badge badge-active">
                    <IconCheck size={12} /> In repertoire
                  </span>
                )}
                <span className="badge">{formatTuneType(t.tuneType)}</span>
                <span className="badge">{t.key}</span>
              </div>
            </button>
          </li>
        ))}
      </ul>

      <InfiniteScrollSentinel
        hasMore={tunesQuery.hasNextPage}
        isLoadingMore={tunesQuery.isFetchingNextPage}
        onLoadMore={() => tunesQuery.fetchNextPage()}
      />

      {tunesQuery.isSuccess && tunes.length === 0 && (
        <p>{submittedSearch ? `No tunes match "${submittedSearch}".` : 'No tunes match.'}</p>
      )}
    </div>
  )
}

function RepertoireFretboardLoader({
  userTuneId,
}: {
  userTuneId: string
}) {
  const query = useQuery({
    queryKey: ['repertoire-item', userTuneId],
    queryFn: () => getRepertoireItem(userTuneId),
  })

  const item = query.data
  if (!item && query.isLoading) return <div className="spinner-row"><Spinner /></div>
  if (!item && query.isError) return <p className="error">Could not load this tune.</p>
  if (!item) return null

  return (
    <Suspense fallback={<div className="spinner-row"><Spinner /></div>}>
      <FretboardTrainer
        key={item.userTuneId}
        item={{
          title: item.title,
          tuneType: formatTuneType(item.tuneType),
          key: item.key,
          abc: item.abc,
          abcText: item.abcText,
        }}
      />
    </Suspense>
  )
}

function PublicFretboardLoader({
  tuneId,
  initialSummary,
}: {
  tuneId: string
  initialSummary: TuneSummary | null
}) {
  const details = useQuery({
    queryKey: ['tune-details', tuneId],
    queryFn: () => getTuneDetails(tuneId),
  })

  if (details.isLoading) return <div className="spinner-row"><Spinner /></div>
  if (details.isError) return <p className="error">Could not load this tune.</p>

  const tune = details.data
  const abcText = tune?.settings[0]?.abcText
  if (!abcText) {
    return (
      <div className="card">
        <p className="error">This tune has no notation to map yet.</p>
      </div>
    )
  }

  return (
    <Suspense fallback={<div className="spinner-row"><Spinner /></div>}>
      <FretboardTrainer
        key={tuneId}
        item={{
          title: tune?.title ?? initialSummary?.title ?? 'Tune',
          tuneType: formatTuneType(tune?.tuneType ?? initialSummary?.tuneType ?? ''),
          key: tune?.key ?? initialSummary?.key,
          abcText,
        }}
      />
    </Suspense>
  )
}

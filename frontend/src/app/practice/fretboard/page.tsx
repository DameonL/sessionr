"use client";

import { lazy, Suspense, useEffect, useState } from 'react'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import {
  formatTuneType,
  getFullRepertoire,
  getRepertoireItem,
  getTuneDetails,
  searchTunes,
  type RepertoireItem,
  type TuneSummary,
} from '../../../services/api'
import { currentUserId, useAuthStatus, useSignal } from '../../../state/appState'
import { usePageMeta, SITE_ORIGIN } from '../../../hooks/usePageMeta'
import { InfiniteScrollSentinel } from '../../../components/InfiniteScrollSentinel'
import { Spinner } from '../../../components/Spinner'

const FretboardTrainer = lazy(() =>
  import('../../../components/FretboardTrainer').then((m) => ({ default: m.FretboardTrainer })),
)

type PickerSource = 'repertoire' | 'library'

export default function FretboardPage() {
  const userId = useSignal(currentUserId)
  const status = useAuthStatus()
  const [searchParams, setSearchParams] = useSearchParams()

  const paramUserTuneId = searchParams.get('userTuneId')
  const paramTuneId = searchParams.get('tuneId')

  const [selectedRepertoire, setSelectedRepertoire] = useState<RepertoireItem | null>(null)
  const [selectedLibraryTune, setSelectedLibraryTune] = useState<TuneSummary | null>(null)
  const [source, setSource] = useState<PickerSource>(userId ? 'repertoire' : 'library')

  useEffect(() => {
    if (!userId && source === 'repertoire') {
      setSource('library')
    }
  }, [userId, source])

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

  const activeUserTuneId = selectedRepertoire?.userTuneId ?? (userId ? paramUserTuneId : null)
  const activeTuneId = selectedLibraryTune?.tuneId ?? (!activeUserTuneId ? paramTuneId : null)

  function clearSelection() {
    setSelectedRepertoire(null)
    setSelectedLibraryTune(null)
    if (paramUserTuneId || paramTuneId) {
      setSearchParams({}, { replace: true })
    }
  }

  if (activeUserTuneId) {
    return (
      <div>
        <div className="detail-controls" style={{ marginBottom: '1rem' }}>
          <button type="button" onClick={clearSelection}>← Choose another tune</button>
        </div>
        <RepertoireFretboardLoader userTuneId={activeUserTuneId} initialItem={selectedRepertoire} />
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
            onClick={() => setSource('repertoire')}
          >
            My Repertoire
          </button>
          <button
            type="button"
            className={source === 'library' ? 'toggled' : ''}
            onClick={() => setSource('library')}
          >
            Tune Library
          </button>
        </div>
      )}

      {userId && source === 'repertoire' ? (
        <RepertoirePicker userId={userId} onPick={(item) => setSelectedRepertoire(item)} />
      ) : (
        <PublicTunePicker onPick={(tune) => setSelectedLibraryTune(tune)} />
      )}
    </div>
  )
}

function RepertoirePicker({
  userId,
  onPick,
}: {
  userId: string
  onPick: (item: RepertoireItem) => void
}) {
  const [filter, setFilter] = useState('')
  const repertoire = useQuery({
    queryKey: ['repertoire', userId],
    queryFn: getFullRepertoire,
  })

  const q = filter.trim().toLowerCase()
  const items = [...(repertoire.data ?? [])]
    .filter((r) => !q || r.title.toLowerCase().includes(q) || r.key.toLowerCase().includes(q))
    .sort((a, b) => {
      const aLearning = a.status === 'Learning' ? 0 : 1
      const bLearning = b.status === 'Learning' ? 0 : 1
      return aLearning - bLearning || a.title.localeCompare(b.title)
    })

  return (
    <div>
      <input
        className="search-box"
        type="search"
        placeholder="Filter your repertoire by title or key…"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        style={{ width: '100%', marginBottom: '1rem' }}
      />

      {repertoire.isLoading && <div className="spinner-row"><Spinner /></div>}
      {repertoire.isError && <p className="error">Could not load your tunebook.</p>}

      <ul className="tune-list">
        {items.map((r) => (
          <li key={r.userTuneId} className="card">
            <button type="button" className="tune-row" onClick={() => onPick(r)}>
              <span className="tune-title">{r.title}</span>
              <span className="tune-meta">
                {formatTuneType(r.tuneType)} · {r.key} · {r.status}
              </span>
            </button>
          </li>
        ))}
      </ul>

      {repertoire.isSuccess && items.length === 0 && (
        <p className="tune-meta">
          {filter ? `No repertoire tunes match "${filter}".` : 'Your tunebook is empty — switch to Tune Library above or add some tunes first.'}
        </p>
      )}
    </div>
  )
}

function PublicTunePicker({ onPick }: { onPick: (tune: TuneSummary) => void }) {
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')

  const tunesQuery = useInfiniteQuery({
    queryKey: ['tune-library', 'fretboard', search],
    queryFn: ({ pageParam = 1 }) => searchTunes(search, '', 'popular', pageParam, 20),
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.page + 1 : undefined),
    initialPageParam: 1,
  })

  const tunes = tunesQuery.data?.pages.flatMap((p) => p.items) ?? []

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          ;(document.activeElement as HTMLElement | null)?.blur()
          setSearch(searchInput.trim())
        }}
        style={{ marginBottom: '1rem' }}
      >
        <input
          className="search-box"
          type="search"
          placeholder="Search tunes by name…"
          value={searchInput}
          onChange={(e) => {
            setSearchInput(e.target.value)
            if (!e.target.value) setSearch('')
          }}
          style={{ width: '100%' }}
        />
      </form>

      {tunesQuery.isLoading && <div className="spinner-row"><Spinner /></div>}
      {tunesQuery.isError && <p className="error">Could not load tunes.</p>}

      <ul className="tune-list">
        {tunes.map((t) => (
          <li key={t.tuneId} className="card">
            <button type="button" className="tune-row" onClick={() => onPick(t)}>
              <span className="tune-title">{t.title}</span>
              <span className="tune-meta">
                {formatTuneType(t.tuneType)} · {t.key}
                {t.repertoireCount > 0 &&
                  ` · ${t.repertoireCount} ${t.repertoireCount === 1 ? 'player' : 'players'}`}
              </span>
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
        <p>{search ? `No tunes match "${search}".` : 'No tunes yet.'}</p>
      )}
    </div>
  )
}

function RepertoireFretboardLoader({
  userTuneId,
  initialItem,
}: {
  userTuneId: string
  initialItem: RepertoireItem | null
}) {
  const query = useQuery({
    queryKey: ['repertoire-item', userTuneId],
    queryFn: () => getRepertoireItem(userTuneId),
    enabled: !initialItem || !(initialItem.abcText ?? initialItem.abc),
  })

  const item = initialItem?.abcText || initialItem?.abc ? initialItem : query.data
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

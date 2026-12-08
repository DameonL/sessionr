"use client";

import { useQuery } from '@tanstack/react-query'
import Link from '@/utils/routerCompat'
import { formatTuneType, getRepertoireTuneIds, type TuneSummary } from '../../services/api'
import { InfiniteScrollSentinel } from '../../components/InfiniteScrollSentinel'
import { Spinner } from '../../components/Spinner'
import { currentUserId, useSignal } from '../../state/appState'
import { IconCheck } from '../../components/Icons'

/** Shared results list for the tune library views (search + browse). */
export function TuneResultsList({
  tunes,
  isLoading,
  isError,
  error,
  hasMore,
  isFetchingMore,
  onLoadMore,
  showRepertoireCount = false,
}: {
  tunes: TuneSummary[]
  isLoading: boolean
  isError: boolean
  error?: unknown
  hasMore: boolean
  isFetchingMore: boolean
  onLoadMore: () => void
  showRepertoireCount?: boolean
}) {
  const userId = useSignal(currentUserId)

  // Browsing the library gave no hint which tunes you already have, so the only way to find out
  // was to open one. Same query as the group repertoire panel, so the two share a cache entry —
  // fetching only the user's TuneId list in a single lightweight request.
  const repertoireQuery = useQuery({
    queryKey: ['repertoire-tune-ids', userId],
    queryFn: getRepertoireTuneIds,
    enabled: !!userId,
  })
  const ownedTuneIds = new Set(repertoireQuery.data ?? [])

  return (
    <>
      {isLoading && <div className="spinner-row"><Spinner /></div>}
      {isError && (
        <p className="error" style={{ marginTop: '1rem' }}>
          Could not load tunes.{error instanceof Error && error.message ? ` (${error.message})` : ''}
        </p>
      )}

      <ul className="tune-list">
        {tunes.map((tune) => (
          <li key={tune.tuneId} className="card">
            <Link href={`/tunes/${tune.tuneId}`} className="tune-row" prefetch={false}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <span className="tune-title" style={{ display: 'block' }}>{tune.title}</span>
                {showRepertoireCount && typeof tune.repertoireCount === 'number' && (
                  <span className="tune-meta" style={{ fontSize: '0.8rem' }}>
                    In {tune.repertoireCount} {tune.repertoireCount === 1 ? 'repertoire' : 'repertoires'}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                {ownedTuneIds.has(tune.tuneId) && (
                  <span className="badge badge-active">
                    <IconCheck size={12} /> In repertoire
                  </span>
                )}
                <span className="badge">{formatTuneType(tune.tuneType)}</span>
                <span className="badge">{tune.key}</span>
              </div>
            </Link>
          </li>
        ))}
      </ul>

      {!isLoading && tunes.length === 0 && (
        <p className="tune-meta italic" style={{ marginTop: '1rem' }}>No tunes found.</p>
      )}

      <InfiniteScrollSentinel
        hasMore={hasMore}
        isLoadingMore={isFetchingMore}
        onLoadMore={onLoadMore}
      />
    </>
  )
}

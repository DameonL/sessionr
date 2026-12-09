"use client";

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import Link from '@/utils/routerCompat'
import {
  formatTuneType,
  getTuneDetails,
  moderatorDeleteTune,
  moderatorUpdateTune,
  type TuneDetails,
} from '../services/api'
import { usePageMeta } from '../hooks/usePageMeta'
import { tuneJsonLd } from '../seo/structuredData'
import { keySlug, typeHubForType, typeHubPath } from '../seo/tuneHubs'
import { currentUserProfile, useSignal, showToast } from '../state/appState'
import { useRouter } from '@/utils/routerCompat'
import { Dialog } from '../components/Dialog'
import { TuneView } from '../components/TuneView'
import { IconArrowLeft, IconGuitar } from '../components/Icons'

/**
 * Public, login-agnostic tune page: view every setting, play and practice along, no account needed.
 *
 * The tune itself is TuneView, the same component the settings modal renders, so the two stay in
 * step. What is left here belongs to this page alone: the way back to the library, and the
 * moderator's master-tune tools.
 */
/** Type and key badges, linked to their landing pages when those exist. */
function TuneHubBadges({ tuneType, tuneKey }: { tuneType: string; tuneKey: string }) {
  const hub = typeHubForType(tuneType)
  const slug = keySlug(tuneKey)
  return (
    <>
      {hub ? (
        <Link href={typeHubPath(hub)} className="badge" prefetch={false}>{formatTuneType(tuneType)}</Link>
      ) : (
        <span className="badge">{formatTuneType(tuneType)}</span>
      )}
      {hub && slug ? (
        <Link href={typeHubPath(hub, slug)} className="badge" prefetch={false}>{tuneKey}</Link>
      ) : (
        <span className="badge">{tuneKey}</span>
      )}
    </>
  )
}

export function TuneLibraryDetail({ tuneId }: { tuneId?: string }) {
  const id = tuneId ?? ''
  const profile = useSignal(currentUserProfile)
  const isModerator = !!profile?.isModerator
  const router = useRouter()
  const queryClient = useQueryClient()

  // Shares the same cache entry as TuneView so SEO metadata updates without an extra fetch.
  const detailsQuery = useQuery({
    queryKey: ['tune-details', id],
    queryFn: () => getTuneDetails(id),
    enabled: !!id,
  })
  const tune = detailsQuery.data
  const tuneTypeLabel = tune ? formatTuneType(tune.tuneType) : ''
  const aliasText = tune && tune.aliases.length > 0 ? ` Also known as ${tune.aliases.slice(0, 4).join(', ')}.` : ''
  const settingCount = tune?.settings.length ?? 0

  usePageMeta(
    detailsQuery.isError
      ? {
          title: 'Tune not found',
          description: 'The requested traditional tune could not be found.',
          robots: 'noindex, nofollow',
        }
      : tune
        ? {
            title: `${tune.title} (${tuneTypeLabel} in ${tune.key})`,
            description: `Play ${tune.title}, a traditional ${tuneTypeLabel.toLowerCase()} in ${tune.key} with ${settingCount} ABC notation ${settingCount === 1 ? 'setting' : 'settings'} and audio playback.${aliasText}`,
            canonicalPath: `/tunes/${tune.tuneId}`,
            ogType: 'music.song',
            jsonLd: tuneJsonLd(tune, tuneTypeLabel),
          }
        : {
            title: 'Tune Details',
            canonicalPath: id ? `/tunes/${id}` : '/tunes',
          }
  )

  const [showEditModal, setShowEditModal] = useState(false)
  const [editTitle, setEditTitle] = useState('')
  const [editType, setEditType] = useState('')
  const [editKey, setEditKey] = useState('')
  const [editAbc, setEditAbc] = useState('')

  const deleteTuneMutation = useMutation({
    mutationFn: () => moderatorDeleteTune(id),
    onSuccess: () => {
      showToast('Tune deleted permanently.', 'info')
      router.push('/tunes')
    },
    onError: (err: Error) => showToast(err.message || 'Failed to delete tune.', 'error'),
  })

  const updateTuneMutation = useMutation({
    mutationFn: () =>
      moderatorUpdateTune(id, {
        title: editTitle.trim(),
        tuneType: editType.trim(),
        key: editKey.trim(),
        masterAbcText: editAbc,
      }),
    onSuccess: () => {
      // The tune is TuneView's query now, so an edit here has to tell it to read the tune again.
      queryClient.invalidateQueries({ queryKey: ['tune-details', id] })
      setShowEditModal(false)
      showToast('Master tune updated.', 'success')
    },
    onError: (err: Error) => showToast(err.message || 'Failed to update tune.', 'error'),
  })

  const header = (details: TuneDetails) => (
    <div className="page-header">
      <div>
        <h1>{details.title}</h1>
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', marginTop: '0.4rem' }}>
          <TuneHubBadges tuneType={details.tuneType} tuneKey={details.key} />
        </div>
      </div>

      <div className="page-header-actions">
        <Link
          href={`/practice/fretboard?tuneId=${encodeURIComponent(details.tuneId)}`}
          className="btn secondary"
          prefetch={false}
        >
          <IconGuitar size={15} /> Map on Fretboard
        </Link>
        {isModerator && (
          <>
            <button
              className="secondary"
              onClick={() => {
                setEditTitle(details.title)
                setEditType(details.tuneType)
                setEditKey(details.key)
                setEditAbc(details.settings[0]?.abcText ?? '')
                setShowEditModal(true)
              }}
            >
              Edit Master Tune
            </button>
            <button
              className="danger"
              onClick={() => {
                if (confirm(`Are you sure you want to permanently delete "${details.title}"?`)) {
                  deleteTuneMutation.mutate()
                }
              }}
              disabled={deleteTuneMutation.isPending}
            >
              Delete Tune
            </button>
          </>
        )}
      </div>
    </div>
  )

  return (
    <section>
      <div style={{ marginBottom: '1rem' }}>
        <Link
          href="/tunes"
          prefetch={false}
          className="quiet-link"
          style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', fontSize: '0.88rem', color: 'var(--muted)' }}
        >
          <IconArrowLeft size={15} /> Tune Library
        </Link>
      </div>

      <TuneView tuneId={id} variant="page" header={header} />

      <Dialog
        isOpen={showEditModal}
        title={`Edit Master Tune: ${editTitle}`}
        onClose={() => setShowEditModal(false)}
        maxWidth="650px"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
          <label>
            Title
            <input type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} required />
          </label>
          <div className="form-row">
            <label>
              Tune Type
              <input type="text" value={editType} onChange={(e) => setEditType(e.target.value)} required />
            </label>
            <label>
              Key
              <input type="text" value={editKey} onChange={(e) => setEditKey(e.target.value)} required />
            </label>
          </div>
          <label>
            Master ABC Notation
            <textarea
              className="abc-textarea"
              rows={8}
              value={editAbc}
              onChange={(e) => setEditAbc(e.target.value)}
              required
            />
          </label>
          <div className="form-actions">
            <button type="button" className="secondary" onClick={() => setShowEditModal(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => updateTuneMutation.mutate()}
              disabled={updateTuneMutation.isPending || !editTitle.trim() || !editAbc.trim()}
            >
              {updateTuneMutation.isPending ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </div>
      </Dialog>
    </section>
  )
}

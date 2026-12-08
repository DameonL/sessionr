"use client";

import { useEffect, useRef, useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import Link from '@/utils/routerCompat'
import { addToRepertoire, formatTuneType, matchTune, type TuneMatchCandidate } from '../services/api'
import { classifyClip, createTuneSample, groupNotes, smoothPitchTrack, SAMPLE_DURATION_MS, type TuneSample } from '../services/tuneMatcher'
import type { RawFrame } from '../services/pitchDetector'
import { currentUserId, useSignal } from '../state/appState'
import { usePageMeta, SITE_ORIGIN } from '../hooks/usePageMeta'
import { Spinner } from '../components/Spinner'
import { IconCheck, IconMic, IconPlus, IconSearch, IconX } from '../components/Icons'

type Phase = 'idle' | 'listening' | 'matching' | 'results'

// Server requires at least 2 notes to form an interval; fewer notes short-circuit
// locally with a mic/quiet-playing hint instead of issuing an invalid API call.
const MIN_NOTES_TO_MATCH = 2

// Purely informational — a low capture count just yields a lower-confidence
// server result (already handled by the "no confident match" messaging), so
// this never blocks submission, only adds a hint on the results screen.
const MIN_NOTES_ADVISORY = 4

// Recording can be stopped early once this much has elapsed, rather than
// always waiting the full sample duration.
const EARLY_STOP_MIN_MS = 5000

const METER_MIN_DB = -80
const METER_MAX_DB = -6

/** Maps raw frame RMS to a 0-100% dBFS bar width so quiet mics remain visible. */
function rmsToMeterPercent(rms: number): number {
  if (rms <= 0) return 0
  const db = 20 * Math.log10(rms)
  return Math.max(0, Math.min(100, ((db - METER_MIN_DB) / (METER_MAX_DB - METER_MIN_DB)) * 100))
}

interface TuneIdDebug {
  simulate(midis: number[], opts?: { autoSubmit?: boolean }): void
  simulateRawFrames(frames: RawFrame[], opts?: { autoSubmit?: boolean }): void
  notes(): number[]
  phase(): string
}

interface WindowWithTuneIdDebug extends Window {
  __tuneIdDebug?: TuneIdDebug
}

function confidenceBadgeClass(confidence: number): string {
  if (confidence >= 70) return 'badge badge-active'
  if (confidence >= 40) return 'badge badge-rusty'
  return 'badge badge-wishlist'
}

/**
 * "What's that tune?" — records a fixed ~20s sample from the mic, then
 * processes the whole clip at once to identify likely matches from the full
 * tune library, with a confidence score per candidate. Audio never leaves the
 * device: it is captured to a buffer, analyzed locally, and only the resulting
 * ordered sequence of notes is sent to the server for matching.
 *
 * Detection is deliberately deferred to the end of the sample rather than done
 * live, frame by frame. Analyzing a finished buffer lets the whole clip be
 * measured at one fixed rate rather than at the display's refresh rate, which
 * is what makes the note grouping stable (see pitchDetector.ts), and lets
 * signal be told from noise using the clip's own statistics rather than a
 * causal per-frame guess (see tuneMatcher.ts).
 *
 * Results are always shown as a ranked list, whether or not anything cleared
 * the confidence threshold — see the results block below for why.
 */
export function TuneIdentifier() {
  const userId = useSignal(currentUserId)

  usePageMeta({
    title: 'Identify a Traditional Tune by Microphone',
    description:
      'Play or hum a traditional Irish reel, jig, or folk melody into your microphone to identify the tune name and view its ABC sheet music.',
    canonicalPath: '/identify',
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'sessionr Tune Identifier',
      url: `${SITE_ORIGIN}/identify`,
      applicationCategory: 'MusicApplication',
      operatingSystem: 'Any',
    },
  })

  const sampleRef = useRef<TuneSample | null>(null)
  const finishTimerRef = useRef<number | null>(null)
  const phaseRef = useRef<Phase>('idle')

  const [phase, setPhase] = useState<Phase>('idle')
  const [elapsedMs, setElapsedMs] = useState(0)
  const [level, setLevel] = useState(0)
  const [capturedCount, setCapturedCount] = useState(0)
  const [micError, setMicError] = useState<string | null>(null)
  const [addedTuneId, setAddedTuneId] = useState<string | null>(null)

  const matchMutation = useMutation({
    mutationFn: (notes: number[]) => matchTune(notes),
  })

  const addMutation = useMutation({
    mutationFn: (tuneId: string) => addToRepertoire(tuneId),
    onSuccess: (_, tuneId) => setAddedTuneId(tuneId),
  })

  function setPhaseBoth(next: Phase) {
    phaseRef.current = next
    setPhase(next)
  }

  function clearFinishTimer() {
    if (finishTimerRef.current !== null) {
      window.clearTimeout(finishTimerRef.current)
      finishTimerRef.current = null
    }
  }

  function runMatch(notes: number[]) {
    setCapturedCount(notes.length)
    if (notes.length < MIN_NOTES_TO_MATCH) {
      matchMutation.reset()
      setPhaseBoth('results')
      return
    }
    setPhaseBoth('matching')
    matchMutation.mutate(notes, {
      onSettled: () => setPhaseBoth('results'),
    })
  }

  function finishRecording() {
    clearFinishTimer()
    const sample = sampleRef.current
    if (!sample) return
    sample.stop()
    runMatch(sample.analyze())
  }

  async function startListening() {
    setMicError(null)
    matchMutation.reset()
    setAddedTuneId(null)
    setElapsedMs(0)
    setLevel(0)
    const sample = createTuneSample()
    sampleRef.current = sample
    try {
      await sample.start((elapsed, rms) => {
        setElapsedMs(elapsed)
        setLevel(rms)
      })
      setPhaseBoth('listening')
      finishTimerRef.current = window.setTimeout(finishRecording, SAMPLE_DURATION_MS)
    } catch {
      setMicError('Microphone unavailable — allow mic access and try again.')
    }
  }

  function reset() {
    clearFinishTimer()
    sampleRef.current?.stop()
    sampleRef.current = null
    setElapsedMs(0)
    setLevel(0)
    setMicError(null)
    matchMutation.reset()
    setAddedTuneId(null)
    setPhaseBoth('idle')
  }

  useEffect(() => {
    return () => {
      clearFinishTimer()
      sampleRef.current?.stop()
    }
  }, [])

  // Hands-free driver for development: __tuneIdDebug.simulate(midis) skips
  // the mic entirely and runs the same match path a completed recording
  // would. simulateRawFrames drives the real classifyClip/groupNotes batch
  // pipeline from synthetic frame data, for exercising the actual
  // classification logic without a microphone.
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') return
    const win = window as WindowWithTuneIdDebug
    let lastNotes: number[] = []
    win.__tuneIdDebug = {
      simulate: (midis, opts) => {
        lastNotes = midis
        setPhaseBoth('listening')
        if (opts?.autoSubmit !== false) runMatch(midis)
      },
      simulateRawFrames: (frames, opts) => {
        const notes = groupNotes(smoothPitchTrack(classifyClip(frames))).map((n) => n.midi)
        lastNotes = notes
        setPhaseBoth('listening')
        if (opts?.autoSubmit !== false) runMatch(notes)
      },
      notes: () => [...lastNotes],
      phase: () => phaseRef.current,
    }
    return () => {
      delete win.__tuneIdDebug
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const candidates: TuneMatchCandidate[] = matchMutation.data?.candidates ?? []
  const hasConfidentMatch = matchMutation.data?.hasConfidentMatch ?? false
  const remainingSeconds = Math.max(0, Math.ceil((SAMPLE_DURATION_MS - elapsedMs) / 1000))
  const canStopEarly = elapsedMs >= EARLY_STOP_MIN_MS

  return (
    <section>
      <h1>What&apos;s That Tune?</h1>
      <p className="tune-meta" style={{ marginBottom: '1rem' }}>
        Play a bit of the tune on your instrument — we&apos;ll record a 20 second sample
        and try to identify it from the tune library, with a confidence score for each
        possible match.
      </p>

      {phase === 'idle' && (
        <div className="identify-hero">
          <div className="landing-card-icon" style={{ width: '3.5rem', height: '3.5rem', borderRadius: '999px', margin: '0 auto 1rem' }}>
            <IconMic size={26} />
          </div>
          <h2 style={{ margin: '0 0 0.5rem' }}>Ready to listen</h2>
          <p className="tune-meta" style={{ maxWidth: '28rem', margin: '0 auto 1.5rem', lineHeight: 1.55 }}>
            Hold your device near the melody instrument and play a phrase or two. Audio is analyzed
            locally on your device — only detected notes are matched against the tune library.
          </p>
          <button className="primary" onClick={startListening} style={{ padding: '0.7rem 1.5rem', fontSize: '0.98rem' }}>
            <IconMic size={18} />
            Start listening
          </button>
          {micError && <p className="error" style={{ marginTop: '1rem' }}>{micError}</p>}
        </div>
      )}

      {phase === 'listening' && (
        <div className="identify-hero">
          <div className="landing-card-icon" style={{ width: '3.25rem', height: '3.25rem', borderRadius: '999px', margin: '0 auto 0.85rem' }}>
            <IconMic size={24} />
          </div>
          <h2 style={{ margin: '0 0 0.35rem' }}>Listening… {remainingSeconds}s remaining</h2>
          <p className="tune-meta" style={{ margin: '0 0 1rem' }}>Play a phrase or two clearly into the microphone.</p>
          <div className="progress-bar-container">
            <div
              className="progress-bar"
              style={{ width: `${Math.min(100, (elapsedMs / SAMPLE_DURATION_MS) * 100)}%` }}
            />
          </div>
          <div className="progress-bar-container">
            <div className="progress-bar" style={{ width: `${rmsToMeterPercent(level)}%` }} />
          </div>
          <div className="detail-controls" style={{ justifyContent: 'center', marginTop: '1.25rem' }}>
            <button className="primary" onClick={finishRecording} disabled={!canStopEarly}>
              <IconSearch size={16} />
              Stop and identify now
            </button>
            <button className="secondary" onClick={reset}>
              <IconX size={16} />
              Cancel
            </button>
          </div>
        </div>
      )}

      {phase === 'matching' && (
        <div className="card spinner-row">
          <Spinner />
          <p className="tune-meta">Matching against the tune library…</p>
        </div>
      )}

      {phase === 'results' && (
        <div>
          <p className="tune-meta" style={{ marginBottom: '1rem' }}>
            Captured {capturedCount} note{capturedCount === 1 ? '' : 's'} from a 20 second sample.
          </p>

          {matchMutation.isError && (
            <p className="error">
              {matchMutation.error instanceof Error && matchMutation.error.message
                ? matchMutation.error.message.replace(/^"|"$/g, '')
                : "Couldn't reach the tune library — try again."}
            </p>
          )}

          {!matchMutation.isError && capturedCount === 0 && (
            <p className="tune-meta">
              No clear playing detected — check that your microphone is unmuted or try
              playing closer to the mic.
            </p>
          )}

          {!matchMutation.isError && capturedCount > 0 && capturedCount < MIN_NOTES_TO_MATCH && (
            <p className="tune-meta">
              Only 1 clear note detected — play at least 2 notes to identify a tune.
            </p>
          )}

          {!matchMutation.isError &&
            capturedCount >= MIN_NOTES_TO_MATCH &&
            capturedCount < MIN_NOTES_ADVISORY && (
              <p className="tune-meta">
                Very few clear notes detected — try recording in a quieter spot or playing
                closer to the mic.
              </p>
            )}

          {!matchMutation.isError && capturedCount >= MIN_NOTES_TO_MATCH && candidates.length === 0 && (
            <p className="badge badge-queue">
              Nothing in the library came close — try playing a longer or cleaner excerpt.
            </p>
          )}

          {candidates.length > 0 && (
            <>
              {/* A ranked list is worth showing whether or not anything cleared the
                  confidence threshold. Noisy session audio routinely puts the right
                  tune first at a confidence too low to assert, and "here are the
                  closest tunes, most likely first" is genuinely useful to a player
                  who can recognise the answer on sight — far more so than being told
                  only that the search failed. */}
              <p className="tune-meta" style={{ marginBottom: '0.5rem' }}>
                {hasConfidentMatch
                  ? 'Closest matches, most likely first:'
                  : 'No confident match — but these are the closest, most likely first:'}
              </p>
              <ul className="tune-list">
                {candidates.map((c, index) => (
                  <li key={c.tuneId} className="card">
                    <div className="tune-row">
                      <span className="tune-title">
                        {index + 1}.{' '}
                        <Link href={`/tunes/${c.tuneId}`} className="quiet-link">{c.title}</Link>
                      </span>
                      <span className={confidenceBadgeClass(c.confidence)}>{Math.round(c.confidence)}%</span>
                    </div>
                    <p className="tune-meta">{formatTuneType(c.tuneType)} · {c.key}</p>
                    <div className="detail-controls">
                      <Link href={`/tunes/${c.tuneId}`}>View tune</Link>
                      {userId ? (
                        addedTuneId === c.tuneId ? (
                          <span className="badge badge-active"><IconCheck size={13} /> Added to repertoire</span>
                        ) : (
                          <button
                            className="secondary"
                            disabled={addMutation.isPending}
                            onClick={() => addMutation.mutate(c.tuneId)}
                          >
                            <IconPlus size={15} />
                            Add to repertoire
                          </button>
                        )
                      ) : (
                        <Link href="/login">Sign in to add</Link>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
              {!hasConfidentMatch && (
                <p className="tune-meta">
                  If none of these look right, a longer or cleaner excerpt usually sharpens it.
                </p>
              )}
            </>
          )}

          <div className="detail-controls">
            <button className="primary" onClick={reset}>
              <IconMic size={16} />
              Try another snippet
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

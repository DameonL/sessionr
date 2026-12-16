import type abcjs from 'abcjs'
// abcjs has no `exports` map and its main entry requires src/, so this is the very module instance
// the synth reads and writes its decoded notes through.
import soundsCache from 'abcjs/src/synth/sounds-cache.js'
import { ensureAudioContextReady } from './audioClock'

/**
 * Keeps a stalled abcjs synth from leaving Play silently dead.
 *
 * Two awaits inside abcjs can stay pending forever, and nothing above them ever finds out:
 *
 * - The sound cache. load-note.js stores one promise per instrument/note, from an XHR with no
 *   timeout, in a module-global cache. A request in flight when the device slept can stay pending
 *   for good, and every later CreateSynth.init() is handed that same promise back. Play then hangs
 *   on every press until the page reloads.
 * - CreateSynth.prime(). If the context is suspended or interrupted when the render finishes, prime
 *   calls resume().then(resolve) with no rejection handler and no timeout. A resume() that rejects
 *   (no user activation left by then, as on Safari) or never settles leaves prime() pending.
 *
 * So every init/prime is bounded, a stall is reported as an AudioStallError naming the stage, and
 * the cache can be cleared of entries that will never settle so a retry fetches them afresh.
 */

export class AudioStallError extends Error {
  readonly stage: string
  constructor(stage: string, timeoutMs: number) {
    super(`Audio stalled at ${stage} (no response after ${timeoutMs}ms)`)
    this.name = 'AudioStallError'
    this.stage = stage
  }
}

export function isAudioStallError(err: unknown): err is AudioStallError {
  return err instanceof AudioStallError
}

/** Rejects with an AudioStallError if `promise` has not settled within `timeoutMs`. */
export function withAudioTimeout<T>(promise: Promise<T>, timeoutMs: number, stage: string): Promise<T> {
  // A late rejection after the timeout has fired must not surface as an unhandled rejection.
  promise.catch(() => {})
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new AudioStallError(stage, timeoutMs)), timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (err) => {
        clearTimeout(timer)
        reject(err)
      },
    )
  })
}

type SoundsCache = Record<string, Record<string, Promise<unknown> | undefined>>

/** Whether a promise has already settled, checked without waiting on it. */
async function settledState(promise: Promise<unknown>): Promise<'ok' | 'bad' | 'pending'> {
  // Promise.race picks the first to settle; an already-settled promise's reaction is queued ahead
  // of the second, already-resolved one, so a settled promise always wins the race.
  return Promise.race([
    promise.then(
      () => 'ok' as const,
      () => 'bad' as const,
    ),
    Promise.resolve().then(() => 'pending' as const),
  ])
}

/**
 * Drops every cached note that is still pending or that failed, so the next init() fetches it
 * again instead of waiting on a request that will never answer. Notes that loaded are kept.
 * Returns how many entries were removed.
 */
export async function evictUnsettledSounds(cache: SoundsCache = soundsCache as SoundsCache): Promise<number> {
  let removed = 0
  for (const instrument of Object.keys(cache)) {
    const notes = cache[instrument]
    if (!notes) continue
    for (const name of Object.keys(notes)) {
      const entry = notes[name]
      if (!entry || typeof (entry as Promise<unknown>).then !== 'function') continue
      const state = await settledState(entry)
      // Re-check: a concurrent init may have replaced the entry while we awaited.
      if (state !== 'ok' && notes[name] === entry) {
        delete notes[name]
        removed++
      }
    }
  }
  return removed
}

/**
 * Primes a synth without letting abcjs's own unguarded resume() wedge it.
 *
 * Making sure the context is running first means prime() takes its plain resolve branch rather than
 * the resume().then(...) one; the timeout covers whatever is left.
 */
export async function primeSafely(synth: abcjs.MidiBuffer, timeoutMs: number, stage = 'prime'): Promise<void> {
  await ensureAudioContextReady()
  await withAudioTimeout(synth.prime(), timeoutMs, stage)
}

/**
 * After the page has been hidden this long, a cached note request may have been cut off by the
 * device sleeping, so the cache is swept as soon as the page is back.
 */
const HIDDEN_SWEEP_MS = 60_000

let sweepListenersInstalled = false

/** Sweeps the sound cache whenever the page comes back from a long time hidden or frozen. */
export function installSoundCacheSweep(): void {
  if (sweepListenersInstalled || typeof document === 'undefined') return
  sweepListenersInstalled = true
  let hiddenAt: number | null = document.visibilityState === 'hidden' ? Date.now() : null
  const onHidden = () => {
    if (hiddenAt === null) hiddenAt = Date.now()
  }
  const onVisible = () => {
    // Date.now rather than performance.now: the monotonic clock pauses across sleep on some
    // platforms, and sleep is exactly the gap this is measuring.
    if (hiddenAt !== null && Date.now() - hiddenAt >= HIDDEN_SWEEP_MS) {
      void evictUnsettledSounds()
    }
    hiddenAt = null
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') onHidden()
    else onVisible()
  })
  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', onHidden)
    window.addEventListener('pageshow', onVisible)
  }
}

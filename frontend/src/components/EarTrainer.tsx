import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import abcjs from 'abcjs'
import Link from '@/utils/routerCompat'
import {
  getEarTrainingProgress,
  logPractice,
  saveEarTrainingProgress,
} from '../services/api'
import { rememberReturnUrl } from '../services/returnUrl'
import { anchorTimerToAudio, ensureAudioContextReady, waitForAudioClock } from '../services/audioClock'
import {
  buildCallResponseChunks,
  buildEarTrainingTune,
  matchCallResponse,
  midiToHz,
  playTargetNote,
  type CallResponseChunk,
  type CallResponseTarget,
} from '../services/earTraining'
import { createPitchListener, midiToNoteName, type PitchListener } from '../services/pitchDetector'
import { INSTRUMENTS, loadInstruments, synthInstrumentOptions } from './instruments'
import { currentUserId, useSignal } from '../state/appState'
import { showBadgeToasts } from '../services/badges'
import { IconCheck, IconMic, IconMusic, IconPlay, IconSparkles, IconVolume } from './Icons'

const EAR_INSTRUMENT_KEY = 'sessionapp.ear-instrument'
const EAR_MODE_KEY = 'sessionapp.ear-mode'

/** Note by note: one pitch per prompt. Bar by bar: a bar (or two) per prompt. */
type TrainingMode = 'note' | 'bar'
type BarsPerChunk = 1 | 2

interface ModeSettings {
  mode: TrainingMode
  barsPerChunk: BarsPerChunk
}

const DEFAULT_MODE_SETTINGS: ModeSettings = { mode: 'note', barsPerChunk: 1 }

function loadModeSettings(): ModeSettings {
  try {
    const raw = localStorage.getItem(EAR_MODE_KEY)
    if (!raw) return DEFAULT_MODE_SETTINGS
    return { ...DEFAULT_MODE_SETTINGS, ...(JSON.parse(raw) as Partial<ModeSettings>) }
  } catch {
    return DEFAULT_MODE_SETTINGS
  }
}

function saveModeSettings(settings: ModeSettings) {
  try {
    localStorage.setItem(EAR_MODE_KEY, JSON.stringify(settings))
  } catch {
    // A full or blocked localStorage shouldn't stop training.
  }
}

const pitchClassOf = (midi: number) => ((midi % 12) + 12) % 12

/**
 * What the trainer reads from a tune. A RepertoireItem fits; so does a public
 * tune with no userTuneId, which trains without saving progress.
 */
export interface EarTrainingTune {
  title: string
  abc?: string
  abcText?: string
  userTuneId?: string
}

interface EarTrainerProps {
  item: EarTrainingTune
}

interface ExtendedTuneObject extends abcjs.TuneObject {
  setTiming(bpm?: number, measuresOfDelay?: number): abcjs.NoteTimingEvent[];
}

interface EarDebug {
  simulate(midi: number, cents?: number): void;
  current(): number | null;
  phase(): string;
}

interface WindowWithEarDebug extends Window {
  __earDebug?: EarDebug;
}

type Phase = 'idle' | 'target' | 'listening' | 'hold' | 'phrase-playback' | 'complete'

/** Phrase reward playback runs slow so the just-learned notes are followable. */
const PHRASE_TEMPO_PERCENT = 70
/** Pause between app audio ending and the mic listening again. */
const MIC_RESUME_DELAY_MS = 150
/**
 * Mic-off pause after a note is detected, so the player can register the
 * result and stop playing before the next target sounds. Without it, a
 * sustained note gets scored against the note that follows it.
 */
const DETECTION_HOLD_MS = 1200

const MISSED_COLOR = '#d97706'

/**
 * Call-and-response ear training. The app sounds a prompt, listens on the
 * microphone, and reveals the phrase's notation as the player finds the
 * pitches on their instrument. Matching is octave-agnostic (pitch class), so
 * any octave — or humming — counts. Progress is saved per phrase and
 * resumable, in either mode.
 *
 * Note by note, the prompt is a single pitch. Bar by bar, it's a whole bar
 * (or two) played back in order: rhythm is ignored, repeated notes count
 * once, and a wrong note replays the bar and starts it again.
 *
 * Mutable exercise state lives in refs because the pitch callback is a
 * long-lived closure created once when the mic starts.
 */
export function EarTrainer({ item }: EarTrainerProps) {
  const userId = useSignal(currentUserId)
  const queryClient = useQueryClient()

  // The server resolves custom ABC -> the entry's setting -> the tune's master ABC.
  const abcText = item.abcText ?? item.abc ?? ''

  const tune = useMemo(() => buildEarTrainingTune(abcText), [abcText])

  const sheetRef = useRef<HTMLDivElement>(null)
  const visualObjRef = useRef<ExtendedTuneObject | null>(null)
  const noteElsRef = useRef<SVGElement[]>([])
  const alignmentOkRef = useRef(true)
  const listenerRef = useRef<PitchListener | null>(null)
  const synthRef = useRef<abcjs.MidiBuffer | null>(null)
  const timerRef = useRef<abcjs.TimingCallbacks | null>(null)
  const phaseRef = useRef<Phase>('idle')
  const holdTimerRef = useRef<number | null>(null)
  const phraseIndexRef = useRef(0)
  const noteIndexRef = useRef(0)
  const revealedCountRef = useRef(0)
  const initializedRef = useRef(false)
  // Bar mode: the current phrase's chunks, which one is sounding, and how
  // many of its targets the player has found.
  const chunksRef = useRef<CallResponseChunk[]>([])
  const chunkIndexRef = useRef(0)
  const targetPosRef = useRef(0)

  const [phase, setPhase] = useState<Phase>('idle')
  const [phraseIndex, setPhraseIndex] = useState(0)
  const [noteIndex, setNoteIndex] = useState(0)
  const [chunkIndex, setChunkIndex] = useState(0)
  const [targetPos, setTargetPos] = useState(0)
  const [modeSettings, setModeSettings] = useState<ModeSettings>(loadModeSettings)
  const modeRef = useRef(modeSettings)
  modeRef.current = modeSettings
  const [feedback, setFeedback] = useState<string | null>(null)
  const [micError, setMicError] = useState<string | null>(null)
  const [audioError, setAudioError] = useState<string | null>(null)
  const [earInstrument, setEarInstrument] = useState<number>(() => {
    const stored = localStorage.getItem(EAR_INSTRUMENT_KEY)
    return stored !== null ? Number(stored) : 110 // default: Fiddle
  })

  // Progress and practice logs belong to a repertoire entry. Without one — a
  // signed-out player on a public tune — training still works, it just starts
  // from the top each time and never calls the private API.
  const userTuneId = userId ? item.userTuneId : undefined
  const canSave = !!userTuneId
  // Read from the pitch callback's closure, like the rest of the drill state.
  const canSaveRef = useRef(canSave)
  canSaveRef.current = canSave

  const progressQuery = useQuery({
    queryKey: ['ear-training', userTuneId],
    queryFn: () => getEarTrainingProgress(userTuneId!),
    enabled: canSave,
  })

  const saveMutation = useMutation({
    mutationFn: (body: { phraseIndex: number; notesRevealed: number; completed: boolean }) =>
      saveEarTrainingProgress(userTuneId!, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['ear-training', userTuneId] })
    },
  })

  const practiceMutation = useMutation({
    mutationFn: () => logPractice(userTuneId!),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['practice-queue', userId] })
      queryClient.invalidateQueries({ queryKey: ['repertoire', userId] })
      showBadgeToasts(data.newBadges)
    },
  })

  function setPhaseBoth(next: Phase) {
    phaseRef.current = next
    setPhase(next)
  }

  function setNoteIndexBoth(next: number) {
    noteIndexRef.current = next
    setNoteIndex(next)
  }

  function setPhraseIndexBoth(next: number) {
    phraseIndexRef.current = next
    setPhraseIndex(next)
  }

  function setChunkIndexBoth(next: number) {
    chunkIndexRef.current = next
    setChunkIndex(next)
  }

  function setTargetPosBoth(next: number) {
    targetPosRef.current = next
    setTargetPos(next)
  }

  function updateModeSettings(patch: Partial<ModeSettings>) {
    const next = { ...modeRef.current, ...patch }
    modeRef.current = next
    setModeSettings(next)
    saveModeSettings(next)
  }

  // Resume from saved progress once, when both the parsed tune and the
  // saved state are available.
  useEffect(() => {
    if (initializedRef.current || !tune || !progressQuery.data) return
    initializedRef.current = true
    revealedCountRef.current = progressQuery.data.notesRevealed
    if (progressQuery.data.completedAt) {
      setPhraseIndexBoth(tune.phrases.length)
      setPhaseBoth('complete')
      return
    }
    setPhraseIndexBoth(Math.min(progressQuery.data.phraseIndex, tune.phrases.length - 1))
  }, [tune, progressQuery.data])

  // Render the current phrase with every note hidden; reveals happen
  // imperatively as the player finds each pitch. Feedback re-renders don't
  // touch this effect, so revealed notes persist.
  useEffect(() => {
    const host = sheetRef.current
    if (!host || !tune) return
    if (phraseIndex >= tune.phrases.length) {
      host.innerHTML = ''
      return
    }
    const phrase = tune.phrases[phraseIndex]
    const objs = abcjs.renderAbc(host, phrase.excerptAbc, {
      responsive: 'resize',
      add_classes: true,
    })
    visualObjRef.current = objs[0] as ExtendedTuneObject

    const noteEls = Array.from(
      host.querySelectorAll<SVGElement>('.abcjs-note:not(.abcjs-rest)'),
    )
    noteElsRef.current = noteEls
    alignmentOkRef.current = noteEls.length === phrase.notes.length
    if (!alignmentOkRef.current) {
      console.warn(
        `Ear trainer: rendered ${noteEls.length} notes but extracted ${phrase.notes.length}; showing full notation.`,
      )
      return
    }
    for (const el of noteEls) {
      el.style.visibility = 'hidden'
    }
    // Beams, slurs, and triplet marks span several notes; keep them hidden
    // until the phrase is done rather than revealing them piecemeal.
    for (const el of host.querySelectorAll<SVGElement>(
      '.abcjs-beam-elem, .abcjs-slur, .abcjs-tie, .abcjs-triplet',
    )) {
      el.style.visibility = 'hidden'
    }
  }, [tune, phraseIndex])

  useEffect(() => {
    return () => {
      listenerRef.current?.stop()
      synthRef.current?.stop()
      timerRef.current?.stop()
      if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current)
    }
  }, [])

  // Hands-free driver for development: __earDebug.simulate(midi) behaves
  // exactly like a stable mic detection.
  useEffect(() => {
    if (process.env.NODE_ENV !== 'development') return
    const win = window as WindowWithEarDebug
    win.__earDebug = {
      simulate: (midi: number, cents = 0) => handleDetectedNote(midi, midiToHz(midi), cents),
      current: () =>
        modeRef.current.mode === 'bar'
          ? currentChunk()?.targets[targetPosRef.current]?.midi ?? null
          : currentNote()?.midi ?? null,
      phase: () => phaseRef.current,
    }
    return () => {
      delete win.__earDebug
    }
  }, [])

  function currentPhrase() {
    return tune?.phrases[phraseIndexRef.current]
  }

  function currentNote() {
    return currentPhrase()?.notes[noteIndexRef.current]
  }

  function currentChunk() {
    return chunksRef.current[chunkIndexRef.current]
  }

  function revealNote(idx: number, missed: boolean) {
    if (!alignmentOkRef.current) return
    const el = noteElsRef.current[idx]
    if (!el) return
    el.style.visibility = 'visible'
    if (missed) {
      el.style.fill = MISSED_COLOR
      el.style.stroke = MISSED_COLOR
    }
  }

  function revealSpanningMarks() {
    const host = sheetRef.current
    if (!host) return
    for (const el of host.querySelectorAll<SVGElement>(
      '.abcjs-beam-elem, .abcjs-slur, .abcjs-tie, .abcjs-triplet',
    )) {
      el.style.visibility = 'visible'
    }
  }

  /**
   * Stops listening and waits out DETECTION_HOLD_MS before `fn`. The phase
   * guard drops a firing that Reveal note / Start over / unmount has since
   * moved past.
   */
  function holdThen(fn: () => void) {
    listenerRef.current?.pause()
    setPhaseBoth('hold')
    if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current)
    holdTimerRef.current = window.setTimeout(() => {
      holdTimerRef.current = null
      if (phaseRef.current !== 'hold') return
      fn()
    }, DETECTION_HOLD_MS)
  }

  function handleDetectedNote(midi: number, _hz: number, cents: number) {
    if (phaseRef.current !== 'listening') return
    if (modeRef.current.mode === 'bar') {
      handleBarNote(midi)
      return
    }
    const note = currentNote()
    if (!note) return
    const played = pitchClassOf(midi)

    const playedName = midiToNoteName(midi)
    let tuningInfo = ''
    if (Math.abs(cents) <= 5) {
      tuningInfo = 'in tune'
    } else if (cents > 0) {
      tuningInfo = `${cents} cents sharp`
    } else {
      tuningInfo = `${Math.abs(cents)} cents flat`
    }

    if (played === note.pitchClass) {
      revealNote(noteIndexRef.current, false)
      setFeedback(`✓ Played ${playedName} (${tuningInfo}) — Got it!`)
      holdThen(advance)
    } else {
      const diff = ((played - note.pitchClass + 18) % 12) - 6
      setFeedback(`✗ Played ${playedName} (${tuningInfo}) — try a bit ${diff < 0 ? 'higher' : 'lower'}`)
      holdThen(playCurrentTarget)
    }
  }

  async function playCurrentTarget() {
    const note = currentNote()
    if (!note) return
    setPhaseBoth('target')
    listenerRef.current?.pause()

    let durationMs = 600
    const visualObj = visualObjRef.current
    if (visualObj && tune) {
      const timings = (visualObj as ExtendedTuneObject).setTiming(visualObj.getBpm()) || []
      const phrase = tune.phrases[phraseIndex]
      if (phrase) {
        const noteEvents = timings.filter((t: abcjs.NoteTimingEvent) => {
          if (t.type !== 'event') return false
          const token = phrase.excerptAbc.substring(t.startChar ?? 0, t.endChar ?? 0).trim()
          return /^[\^=_A-Ga-g]/.test(token)
        })
        const targetNoteEvent = noteEvents[noteIndexRef.current]
        if (targetNoteEvent) {
          const fullIdx = timings.indexOf(targetNoteEvent)
          if (fullIdx !== -1 && fullIdx + 1 < timings.length) {
            const naturalDuration = timings[fullIdx + 1].milliseconds - targetNoteEvent.milliseconds
            durationMs = Math.round(naturalDuration * (100 / PHRASE_TEMPO_PERCENT))
          }
        }
      }
    }

    await playTargetNote(note.midi, durationMs, earInstrument)
    window.setTimeout(() => {
      if (phaseRef.current !== 'target') return
      listenerRef.current?.resume()
      setPhaseBoth('listening')
    }, MIC_RESUME_DELAY_MS)
  }

  // --- Bar mode ---

  function revealTarget(target: CallResponseTarget, missed: boolean) {
    for (const idx of target.noteIndices) revealNote(idx, missed)
  }

  /**
   * Scores one detection against the bar being played back. Hits keep the
   * mic open — the player plays straight through — and only a finished bar
   * or a wrong note takes the DETECTION_HOLD_MS pause.
   */
  function handleBarNote(midi: number) {
    const chunk = currentChunk()
    if (!chunk) return
    const position = targetPosRef.current
    const result = matchCallResponse(chunk.targets, position, pitchClassOf(midi))
    const playedName = midiToNoteName(midi)

    switch (result.kind) {
      case 'ignore':
        return
      case 'hit':
        revealTarget(chunk.targets[position], false)
        setTargetPosBoth(result.position)
        setFeedback(`✓ ${playedName} — ${result.position} of ${chunk.targets.length}`)
        return
      case 'done':
        revealTarget(chunk.targets[position], false)
        setTargetPosBoth(chunk.targets.length)
        setFeedback(`✓ ${chunk.barCount === 1 ? 'Bar' : 'Bars'} complete!`)
        holdThen(nextChunk)
        return
      case 'miss':
        setFeedback(`✗ Played ${playedName}, expected note ${position + 1} — listen again`)
        holdThen(playCurrentChunk)
        return
    }
  }

  /** Plays the current chunk, then listens for it from its first note. */
  async function playCurrentChunk() {
    const phrase = currentPhrase()
    const chunk = currentChunk()
    if (!phrase || !chunk) return
    setPhaseBoth('target')
    listenerRef.current?.pause()
    setTargetPosBoth(0)

    // A chunk narrower than its phrase plays from its own bar's excerpt,
    // parsed without rendering; otherwise the rendered phrase is the chunk.
    const visualObj =
      chunk.barCount < phrase.barExcerpts.length
        ? (abcjs.renderAbc('*', phrase.barExcerpts[chunk.firstBar])[0] as ExtendedTuneObject)
        : visualObjRef.current
    await playAudio(visualObj)

    if (phaseRef.current !== 'target') return
    listenerRef.current?.resume()
    setPhaseBoth('listening')
  }

  function startChunk() {
    const chunk = currentChunk()
    if (!chunk) return
    // A tie carried in from the previous bar is never asked for, so show it
    // up front rather than leave a gap until the phrase ends.
    const asked = new Set(chunk.targets.flatMap((t) => t.noteIndices))
    for (const idx of chunk.noteIndices) {
      if (!asked.has(idx)) revealNote(idx, false)
    }
    if (chunk.targets.length === 0) {
      nextChunk()
      return
    }
    playCurrentChunk()
  }

  function nextChunk() {
    const next = chunkIndexRef.current + 1
    if (next >= chunksRef.current.length) {
      completePhrase()
      return
    }
    setChunkIndexBoth(next)
    setFeedback(null)
    startChunk()
  }

  /** "Reveal bar": shows the rest of the chunk as missed and moves on. */
  function revealChunkRest() {
    const chunk = currentChunk()
    if (!chunk) return
    // Cut off a prompt still sounding, so it can't resume listening under
    // the next one. A stopped timer never reports its end.
    synthRef.current?.stop()
    timerRef.current?.stop()
    const remaining = chunk.targets.slice(targetPosRef.current)
    for (const target of remaining) revealTarget(target, true)
    revealedCountRef.current += remaining.length
    nextChunk()
    // nextChunk clears feedback; a finished phrase sets its own.
    if (phaseRef.current === 'target') setFeedback('Revealed — on to the next bar')
  }

  // --- Note mode ---

  function advance() {
    const phrase = currentPhrase()
    if (!phrase) return
    let idx = noteIndexRef.current + 1
    while (idx < phrase.notes.length && phrase.notes[idx].isTieContinuation) {
      revealNote(idx, false)
      idx++
    }
    if (idx >= phrase.notes.length) {
      completePhrase()
      return
    }
    setNoteIndexBoth(idx)
    playCurrentTarget()
  }

  function startCurrentPhrase() {
    const phrase = currentPhrase()
    if (!phrase) return
    if (modeRef.current.mode === 'bar') {
      chunksRef.current = buildCallResponseChunks(phrase, modeRef.current.barsPerChunk)
      setChunkIndexBoth(0)
      setTargetPosBoth(0)
      startChunk()
      return
    }
    let idx = 0
    while (idx < phrase.notes.length && phrase.notes[idx].isTieContinuation) {
      revealNote(idx, false)
      idx++
    }
    if (idx >= phrase.notes.length) {
      completePhrase()
      return
    }
    setNoteIndexBoth(idx)
    playCurrentTarget()
  }

  async function completePhrase() {
    if (!tune) return
    setPhaseBoth('phrase-playback')
    setFeedback('✓ Phrase complete — listen back!')
    listenerRef.current?.pause()
    revealSpanningMarks()
    for (let i = 0; i < (currentPhrase()?.notes.length ?? 0); i++) {
      revealNote(i, false)
    }
    await playPhraseAudio()

    const next = phraseIndexRef.current + 1
    const done = next >= tune.phrases.length
    if (canSaveRef.current) {
      saveMutation.mutate({
        phraseIndex: next,
        notesRevealed: revealedCountRef.current,
        completed: done,
      })
    }
    if (done) {
      setPhaseBoth('complete')
      setFeedback(null)
      return
    }
    setPhraseIndexBoth(next)
    setNoteIndexBoth(0)
    window.setTimeout(() => {
      setFeedback(null)
      startCurrentPhrase()
    }, 800)
  }

  /** Plays the current phrase excerpt; resolves when it ends (or fails). */
  function playPhraseAudio(): Promise<void> {
    return playAudio(visualObjRef.current)
  }

  /**
   * Plays a parsed tune at PHRASE_TEMPO_PERCENT; resolves MIC_RESUME_DELAY_MS
   * after it ends, or at once if it can't play.
   */
  function playAudio(visualObj: ExtendedTuneObject | null): Promise<void> {
    if (!visualObj) {
      return Promise.resolve()
    }
    const audioReadyPromise = ensureAudioContextReady()
    return new Promise((resolve) => {
      ;(async () => {
        try {
          const ready = await audioReadyPromise
          if (!ready) {
            throw new Error('AudioContext could not be resumed')
          }
          const bpm = Math.round(visualObj.getBpm() * (PHRASE_TEMPO_PERCENT / 100))
          const synth = new abcjs.synth.CreateSynth()
          synthRef.current = synth
          await synth.init({
            visualObj,
            millisecondsPerMeasure: visualObj.millisecondsPerMeasure(bpm),
            options: { ...synthInstrumentOptions(loadInstruments()), program: earInstrument },
          })
          await synth.prime()
          await waitForAudioClock()
          const timer = new abcjs.TimingCallbacks(visualObj, {
            qpm: bpm,
            eventCallback: (ev: abcjs.NoteTimingEvent | null) => {
              if (!ev) {
                timer.stop()
                window.setTimeout(resolve, MIC_RESUME_DELAY_MS)
              }
              return undefined
            },
          })
          timerRef.current = timer
          synth.start()
          timer.start()
          // The timer latches its zero on the next animation frame, not here, so pin it to the
          // audio clock rather than letting whatever delay precedes that frame become an offset.
          requestAnimationFrame(() => {
            if (timerRef.current !== timer) return
            anchorTimerToAudio(timer, synth)
          })
        } catch {
          setAudioError('Audio unavailable (soundfont could not be loaded).')
          resolve()
        }
      })()
    })
  }

  async function begin() {
    setMicError(null)
    if (!listenerRef.current) {
      const listener = createPitchListener()
      listenerRef.current = listener
      try {
        await listener.start(handleDetectedNote)
      } catch {
        setMicError(
          'Microphone unavailable — allow mic access and reload to play along, or step through with "Reveal note".',
        )
      }
    }
    startCurrentPhrase()
  }

  function revealCurrent() {
    if (phaseRef.current !== 'listening' && phaseRef.current !== 'target') return
    if (modeRef.current.mode === 'bar') {
      revealChunkRest()
      return
    }
    revealNote(noteIndexRef.current, true)
    revealedCountRef.current++
    setFeedback('Revealed — on to the next note')
    setPhaseBoth('listening')
    advance()
  }

  async function hearPhrase() {
    if (phaseRef.current === 'phrase-playback' || phaseRef.current === 'target') return
    const wasIdle = phaseRef.current === 'idle'
    setPhaseBoth('phrase-playback')
    listenerRef.current?.pause()
    await playPhraseAudio()
    window.setTimeout(() => {
      if (wasIdle) {
        setPhaseBoth('idle')
      } else {
        // The phrase interrupted the bar, so it's played back from the top.
        if (modeRef.current.mode === 'bar') setTargetPosBoth(0)
        listenerRef.current?.resume()
        setPhaseBoth('listening')
      }
    }, MIC_RESUME_DELAY_MS)
  }

  function startOver() {
    if (!tune) return
    if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current)
    revealedCountRef.current = 0
    if (canSaveRef.current) saveMutation.mutate({ phraseIndex: 0, notesRevealed: 0, completed: false })
    setPhraseIndexBoth(0)
    setNoteIndexBoth(0)
    setChunkIndexBoth(0)
    setTargetPosBoth(0)
    setFeedback(null)
    setPhaseBoth('idle')
  }

  if (!tune) {
    return (
      <div className="card">
        <p className="error">
          This tune's notation can't be used for ear training yet (unsupported ABC).
        </p>
      </div>
    )
  }

  const phrase = tune.phrases[phraseIndex]
  const barMode = modeSettings.mode === 'bar'
  const targetsInPhrase = phrase?.notes.filter((n) => !n.isTieContinuation).length ?? 0
  const noteNumber = phrase
    ? phrase.notes.slice(0, noteIndex + 1).filter((n) => !n.isTieContinuation).length
    : 0

  let progressDetail = ''
  if (phase !== 'idle') {
    const chunk = chunksRef.current[chunkIndex]
    if (barMode && chunk && phrase) {
      const bars =
        chunk.barCount === 1
          ? `bar ${chunk.firstBar + 1} of ${phrase.barExcerpts.length}`
          : `bars ${chunk.firstBar + 1}–${chunk.firstBar + chunk.barCount}`
      const total = chunk.targets.length
      progressDetail = ` · ${bars} · note ${Math.min(targetPos + 1, total)} of ${total}`
    } else if (!barMode) {
      progressDetail = ` · note ${noteNumber} of ${targetsInPhrase}`
    }
  }

  return (
    <div className="card">
      <div className="set-header">
        <h2>{item.title}</h2>
        <span className="tune-meta">
          {phase === 'complete'
            ? `${tune.phrases.length} phrases learned`
            : `Phrase ${Math.min(phraseIndex + 1, tune.phrases.length)} of ${tune.phrases.length}` +
              progressDetail}
        </span>
      </div>

      {phase !== 'complete' && <div className="sheet-music" ref={sheetRef} />}

      {feedback && <p className="badge badge-queue">{feedback}</p>}
      {phase === 'listening' && (
        <p className="tune-meta" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}>
          <IconMic size={14} /> Listening — play the {barMode ? 'notes back in order' : 'note'} on your instrument…
        </p>
      )}
      {phase === 'target' && <p className="tune-meta" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}><IconVolume size={14} /> Listen…</p>}
      {phase === 'phrase-playback' && <p className="tune-meta" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem' }}><IconMusic size={14} /> Playing the phrase…</p>}

      {phase === 'idle' && (
        <div className="detail-controls" style={{ marginBottom: '0.75rem' }}>
          <button
            className={barMode ? '' : 'toggled'}
            onClick={() => updateModeSettings({ mode: 'note' })}
          >
            Note by note
          </button>
          <button
            className={barMode ? 'toggled' : ''}
            onClick={() => updateModeSettings({ mode: 'bar' })}
          >
            Bar by bar
          </button>
          {barMode && (
            <>
              <button
                className={modeSettings.barsPerChunk === 1 ? 'toggled' : ''}
                onClick={() => updateModeSettings({ barsPerChunk: 1 })}
              >
                1 bar
              </button>
              <button
                className={modeSettings.barsPerChunk === 2 ? 'toggled' : ''}
                onClick={() => updateModeSettings({ barsPerChunk: 2 })}
              >
                2 bars
              </button>
            </>
          )}
        </div>
      )}

      {phase === 'idle' && (
        <div className="detail-controls">
          <button className="primary" onClick={begin}><IconPlay size={14} /> Start ear training</button>
          <button onClick={hearPhrase}><IconMusic size={14} /> Hear the phrase first</button>
          <label>
            Instrument
            <select
              value={earInstrument}
              onChange={(e) => {
                const val = Number((e.target as HTMLSelectElement).value)
                setEarInstrument(val)
                localStorage.setItem(EAR_INSTRUMENT_KEY, String(val))
              }}
            >
              {INSTRUMENTS.map((ins) => (
                <option key={ins.value} value={ins.value}>{ins.label}</option>
              ))}
            </select>
          </label>
        </div>
      )}

      {(phase === 'listening' || phase === 'target' || phase === 'hold') && (
        <div className="detail-controls">
          <button onClick={barMode ? playCurrentChunk : playCurrentTarget} disabled={phase !== 'listening'}>
            <IconVolume size={14} /> Hear {barMode ? 'bar' : 'note'} again
          </button>
          <button onClick={hearPhrase} disabled={phase !== 'listening'}>
            <IconMusic size={14} /> Hear phrase
          </button>
          <button className="danger" onClick={revealCurrent} disabled={phase === 'hold'}>
            Reveal {barMode ? 'bar' : 'note'}
          </button>
        </div>
      )}

      {phase === 'complete' && (
        <div>
          <p className="badge badge-active" style={{ marginBottom: '0.75rem' }}>
            <IconSparkles size={13} /> You've learned "{item.title}" by ear!
          </p>
          <div className="detail-controls">
            {canSave ? (
              <button className="primary" disabled={practiceMutation.isPending} onClick={() => practiceMutation.mutate()}>
                <IconCheck size={14} /> Log practice
              </button>
            ) : (
              <Link href="/login" prefetch={false} onClick={() => rememberReturnUrl()}>
                <button>Sign in to save your progress</button>
              </Link>
            )}
            <button onClick={startOver}>↻ Start over</button>
          </div>
          {practiceMutation.isSuccess && <p className="tune-meta">Practice logged.</p>}
        </div>
      )}

      {micError && <p className="error">{micError}</p>}
      {audioError && <p className="error">{audioError}</p>}
    </div>
  )
}

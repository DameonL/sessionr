import { useEffect, useMemo, useRef, useState } from 'react'
import abcjs from 'abcjs'
import { fixAbcRepeats } from '../services/abcTools'
import { anchorTimerToAudio, ensureAudioContextReady, waitForAudioClock } from '../services/audioClock'
import { IconEdit, IconPause, IconPlay, IconSettings } from './Icons'
import {
  DEFAULT_CUSTOM_TUNING,
  INSTRUMENT_PRESETS,
  MAX_COMFORT_SPAN,
  MAX_CUSTOM_STRINGS,
  MIN_COMFORT_SPAN,
  MIN_CUSTOM_STRINGS,
  clampComfortSpan,
  clampStringMidi,
  formatPositionLabel,
  getDefaultComfortSpan,
  resolveInstrument,
  suggestOctaveShift,
  type CustomTuningConfig,
  type FingerCount,
  type OctaveAlignmentMode,
  type SpanMode,
} from '../services/fretboardInstruments'
import {
  evaluateTuneForHandPosition,
  type AccessiblePosition,
  type EvaluatedNote,
} from '../services/fretboardMapper'
import { annotateSheetMusicReachability } from '../services/fretboardStaffOverlay'
import { extractNotesFromVisualObj, type ParsedFretboardTune } from '../services/fretboardTune'
import { spellMidiNote } from '../services/noteSpelling'
import { midiToNoteName } from '../services/pitchDetector'
import { FretboardSvg } from './FretboardSvg'

export interface FretboardTuneInput {
  title: string
  tuneType?: string
  key?: string
  abc?: string
  abcText?: string
}

interface FretboardPrefs {
  instrumentId: string
  tuningId: string
  customTuning: CustomTuningConfig
  fingers: FingerCount
  comfortSpanOverride: number | null
  octaveAlignment: OctaveAlignmentMode
  showBarContext: boolean
}

const PREFS_STORAGE_KEY = 'sessionapp.fretboard-prefs'

const DEFAULT_PREFS: FretboardPrefs = {
  instrumentId: 'mandolin',
  tuningId: 'gdae',
  customTuning: DEFAULT_CUSTOM_TUNING,
  fingers: 4,
  comfortSpanOverride: null,
  octaveAlignment: 'auto',
  showBarContext: true,
}

function loadPrefs(): FretboardPrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY)
    if (!raw) return DEFAULT_PREFS
    const parsed = JSON.parse(raw) as Partial<FretboardPrefs>
    return {
      ...DEFAULT_PREFS,
      ...parsed,
      customTuning: {
        ...DEFAULT_CUSTOM_TUNING,
        ...(parsed.customTuning ?? {}),
      },
    }
  } catch {
    return DEFAULT_PREFS
  }
}

function savePrefs(prefs: FretboardPrefs): void {
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs))
  } catch {
    // Ignore storage quota/privacy-mode errors
  }
}

interface ExtendedTuneObject extends abcjs.TuneObject {
  setTiming(bpm?: number, measuresOfDelay?: number): abcjs.NoteTimingEvent[]
}

export function FretboardTrainer({ item }: { item: FretboardTuneInput }) {
  const rawAbc = item.abcText ?? item.abc ?? ''

  const [prefs, setPrefs] = useState<FretboardPrefs>(loadPrefs)
  const [showAdvanced, setShowAdvanced] = useState(() => loadPrefs().instrumentId === 'custom')
  const [parsedTune, setParsedTune] = useState<ParsedFretboardTune>({
    engravedAbc: '',
    prefersFlats: false,
    notes: [],
    barCount: 0,
  })
  const [activeNoteIndex, setActiveNoteIndex] = useState(0)
  const [playbackStatus, setPlaybackStatus] = useState<'stopped' | 'playing' | 'paused'>('stopped')
  const [bpm, setBpm] = useState(90)
  const [audioError, setAudioError] = useState<string | null>(null)

  const sheetRef = useRef<HTMLDivElement>(null)
  const visualObjRef = useRef<ExtendedTuneObject | null>(null)
  const noteElsRef = useRef<SVGElement[]>([])
  const highlightedRef = useRef<Element[]>([])
  const synthRef = useRef<abcjs.MidiBuffer | null>(null)
  const timerRef = useRef<abcjs.TimingCallbacks | null>(null)
  const playSessionRef = useRef(0)

  const updatePrefs = (patch: Partial<FretboardPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch }
      savePrefs(next)
      return next
    })
  }

  const instrument = useMemo(
    () => resolveInstrument(prefs.instrumentId, prefs.tuningId, prefs.customTuning),
    [prefs.instrumentId, prefs.tuningId, prefs.customTuning],
  )

  const defaultComfortSpan = useMemo(
    () => getDefaultComfortSpan(prefs.fingers, instrument.spanMode),
    [prefs.fingers, instrument.spanMode],
  )

  const effectiveComfortSpan =
    prefs.comfortSpanOverride !== null ? clampComfortSpan(prefs.comfortSpanOverride) : defaultComfortSpan

  const maxHandPosition = Math.max(1, instrument.fretCount - effectiveComfortSpan)
  const [handPosition, setHandPosition] = useState(() => instrument.basePositionFret)

  // Reset hand position to Position 1 when switching instruments or tunings
  useEffect(() => {
    setHandPosition(instrument.basePositionFret)
  }, [instrument.id, prefs.tuningId, instrument.basePositionFret])

  const clampedHandPosition = Math.max(1, Math.min(maxHandPosition, handPosition))

  const autoOctaveShift = useMemo(
    () =>
      suggestOctaveShift(
        parsedTune.notes.map((n) => n.midi),
        instrument.strings,
        instrument.fretCount,
      ),
    [parsedTune.notes, instrument.strings, instrument.fretCount],
  )

  const effectiveOctaveShift =
    prefs.octaveAlignment === 'auto' ? autoOctaveShift : Number(prefs.octaveAlignment)

  const evaluation = useMemo(
    () =>
      evaluateTuneForHandPosition(parsedTune.notes, {
        instrument,
        handPosition: clampedHandPosition,
        fingers: prefs.fingers,
        comfortSpan: effectiveComfortSpan,
        octaveShift: effectiveOctaveShift,
      }),
    [
      parsedTune.notes,
      instrument,
      clampedHandPosition,
      prefs.fingers,
      effectiveComfortSpan,
      effectiveOctaveShift,
    ],
  )

  const evaluationRef = useRef(evaluation)
  evaluationRef.current = evaluation
  const instrumentRef = useRef(instrument)
  instrumentRef.current = instrument

  const safeNoteIndex =
    evaluation.notes.length > 0 ? Math.min(activeNoteIndex, evaluation.notes.length - 1) : 0
  const activeNote: EvaluatedNote | null = evaluation.notes[safeNoteIndex] ?? null

  const activeBarNotes = useMemo(() => {
    if (!prefs.showBarContext || !activeNote) return []
    return evaluation.notes.filter((n) => n.barIndex === activeNote.barIndex)
  }, [prefs.showBarContext, evaluation.notes, activeNote])

  function clearNoteHighlights() {
    for (const el of highlightedRef.current) {
      el.classList.remove('highlight')
    }
    highlightedRef.current = []
  }

  function highlightNoteByIndex(index: number) {
    clearNoteHighlights()
    const el = noteElsRef.current[index]
    if (el) {
      el.classList.add('highlight')
      highlightedRef.current.push(el)
    }
  }

  function auditionMidi(midi: number) {
    void ensureAudioContextReady()
      .then((ready) => {
        if (!ready) return
        return abcjs.synth.playEvent(
          [
            {
              pitch: midi,
              volume: 90,
              start: 0,
              duration: 0.45,
              instrument: instrumentRef.current.midiProgram,
              gap: 0,
            },
          ],
          [],
          1000,
        )
      })
      .catch(() => {})
  }

  function stopPlayback() {
    playSessionRef.current += 1
    synthRef.current?.stop()
    synthRef.current = null
    timerRef.current?.stop()
    timerRef.current = null
    setPlaybackStatus('stopped')
    highlightNoteByIndex(safeNoteIndex)
  }

  // Render ABC sheet music & extract exact notes/offsets once per tune
  useEffect(() => {
    stopPlayback()
    const host = sheetRef.current
    if (!host || !rawAbc.trim()) {
      setParsedTune({ engravedAbc: '', prefersFlats: false, notes: [], barCount: 0 })
      return
    }

    const engravedAbc = fixAbcRepeats(rawAbc)
    const visualObj = abcjs.renderAbc(host, engravedAbc, {
      responsive: 'resize',
      add_classes: true,
      clickListener: (abcElem) => {
        if (abcElem.rest) return
        const startChar = typeof abcElem.startChar === 'number' ? abcElem.startChar : -1
        const idx = evaluationRef.current.notes.findIndex((n) => n.startChar === startChar)
        if (idx !== -1) {
          setActiveNoteIndex(idx)
          const clickedNote = evaluationRef.current.notes[idx]
          if (clickedNote && clickedNote.status !== 'unplayable') auditionMidi(clickedNote.midi)
        }
      },
    })[0] as ExtendedTuneObject | undefined

    if (!visualObj) {
      setParsedTune({ engravedAbc, prefersFlats: false, notes: [], barCount: 0 })
      return
    }

    try {
      visualObj.setUpAudio({})
    } catch {
      // Keep rendering even if audio metadata fails on unusual ABC
    }
    const naturalBpm = visualObj.getBpm()
    const initialBpm =
      naturalBpm > 0 ? Math.min(180, Math.max(40, Math.round(naturalBpm * 0.75))) : 90
    setBpm(initialBpm)
    visualObj.setTiming(initialBpm)

    visualObjRef.current = visualObj
    noteElsRef.current = Array.from(host.querySelectorAll<SVGElement>('.abcjs-note:not(.abcjs-rest)'))
    const extracted = extractNotesFromVisualObj(visualObj, engravedAbc)
    setParsedTune(extracted)
    setActiveNoteIndex(0)

    return () => {
      playSessionRef.current += 1
      synthRef.current?.stop()
      timerRef.current?.stop()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawAbc])

  // Color-code staff noteheads relative to the player's currently selected hand position
  useEffect(() => {
    const svg = sheetRef.current?.querySelector('svg') as SVGSVGElement | null
    annotateSheetMusicReachability(svg, noteElsRef.current, evaluation)
  }, [evaluation])

  // Sync active note highlight on sheet music when stopped/paused
  useEffect(() => {
    if (playbackStatus === 'playing') return
    highlightNoteByIndex(safeNoteIndex)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeNoteIndex, parsedTune, playbackStatus])

  async function startOrResumePlayback() {
    const visualObj = visualObjRef.current
    if (!visualObj) return

    if (playbackStatus === 'paused' && synthRef.current && timerRef.current) {
      await ensureAudioContextReady()
      const synth = synthRef.current
      const timer = timerRef.current
      synth.resume()
      timer.start()
      const session = playSessionRef.current
      requestAnimationFrame(() => {
        if (playSessionRef.current !== session) return
        anchorTimerToAudio(timer, synth)
      })
      setPlaybackStatus('playing')
      return
    }

    stopPlayback()
    const session = ++playSessionRef.current
    setAudioError(null)

    try {
      const ready = await ensureAudioContextReady()
      if (!ready || playSessionRef.current !== session) return

      visualObj.setTiming(bpm)
      const synth = new abcjs.synth.CreateSynth()
      await synth.init({
        visualObj,
        millisecondsPerMeasure: visualObj.millisecondsPerMeasure(bpm),
        options: { program: instrument.midiProgram },
      })
      await synth.prime()
      if (playSessionRef.current !== session) return

      const timer = new abcjs.TimingCallbacks(visualObj, {
        qpm: bpm,
        eventCallback: (ev) => {
          if (playSessionRef.current !== session) return undefined
          clearNoteHighlights()
          if (!ev) {
            setPlaybackStatus('stopped')
            return undefined
          }
          for (const group of ev.elements ?? []) {
            for (const el of group) {
              el.classList.add('highlight')
              highlightedRef.current.push(el)
            }
          }
          if (typeof ev.startChar === 'number') {
            const idx = evaluationRef.current.notes.findIndex((n) => n.startChar === ev.startChar)
            if (idx !== -1) {
              setActiveNoteIndex(idx)
            }
          }
          return undefined
        },
      })

      synthRef.current = synth
      timerRef.current = timer

      await waitForAudioClock()
      if (playSessionRef.current !== session) return
      synth.start()
      timer.start()
      requestAnimationFrame(() => {
        if (playSessionRef.current !== session) return
        anchorTimerToAudio(timer, synth)
      })
      setPlaybackStatus('playing')
    } catch (err) {
      setAudioError((err as Error).message || 'Could not start audio playback.')
      setPlaybackStatus('stopped')
    }
  }

  function pausePlayback() {
    synthRef.current?.pause()
    timerRef.current?.pause()
    setPlaybackStatus('paused')
  }

  function jumpToNote(index: number, sound = true) {
    if (evaluation.notes.length === 0) return
    if (playbackStatus !== 'stopped') stopPlayback()
    const clamped = Math.max(0, Math.min(evaluation.notes.length - 1, index))
    setActiveNoteIndex(clamped)
    const target = evaluation.notes[clamped]
    if (sound && target && target.status !== 'unplayable') {
      auditionMidi(target.midi)
    }
  }

  function moveHandWindowTo(fret: number) {
    setHandPosition(Math.max(1, Math.min(maxHandPosition, fret)))
  }

  function handleInstrumentChange(newInstrumentId: string) {
    if (newInstrumentId === 'custom') {
      updatePrefs({ instrumentId: 'custom' })
      setShowAdvanced(true)
      return
    }
    const preset = INSTRUMENT_PRESETS.find((p) => p.id === newInstrumentId) ?? INSTRUMENT_PRESETS[0]
    updatePrefs({
      instrumentId: preset.id,
      tuningId: preset.tunings[0].id,
      comfortSpanOverride: null,
    })
  }

  function customizeCurrentPreset() {
    updatePrefs({
      instrumentId: 'custom',
      customTuning: {
        strings: [...instrument.strings],
        fretless: instrument.fretless,
        fretCount: instrument.fretCount,
        basePositionFret: instrument.basePositionFret,
        spanMode: instrument.spanMode,
      },
    })
    setShowAdvanced(true)
  }

  function updateCustomString(index: number, delta: number) {
    const next = [...prefs.customTuning.strings]
    next[index] = clampStringMidi(next[index] + delta)
    updatePrefs({
      customTuning: { ...prefs.customTuning, strings: next },
    })
  }

  function addCustomString() {
    if (prefs.customTuning.strings.length >= MAX_CUSTOM_STRINGS) return
    const top = prefs.customTuning.strings[prefs.customTuning.strings.length - 1] ?? 64
    updatePrefs({
      customTuning: {
        ...prefs.customTuning,
        strings: [...prefs.customTuning.strings, clampStringMidi(top + 5)],
      },
    })
  }

  function removeCustomString(index: number) {
    if (prefs.customTuning.strings.length <= MIN_CUSTOM_STRINGS) return
    updatePrefs({
      customTuning: {
        ...prefs.customTuning,
        strings: prefs.customTuning.strings.filter((_, i) => i !== index),
      },
    })
  }

  function formatSpotDetail(pos: AccessiblePosition): string {
    const str = midiToNoteName(instrument.strings[pos.stringIndex])
    const fretText =
      pos.fret === 0 ? 'open' : `${instrument.fretless ? 'pos' : 'fret'} ${pos.fret}`
    if (pos.status === 'open') return `${str} open`
    if (pos.status === 'in-position') return `${str} ${fretText} (F${pos.finger})`
    if (pos.status === 'reach') return `${str} ${fretText} (F${pos.finger}+ reach)`
    return `${str} ${fretText}`
  }

  const activePreset = INSTRUMENT_PRESETS.find((p) => p.id === prefs.instrumentId)
  const hasAdvancedOverrides =
    prefs.comfortSpanOverride !== null || prefs.octaveAlignment !== 'auto'
  const posLabel = formatPositionLabel(clampedHandPosition, instrument.basePositionFret)
  const winEndFret = Math.min(instrument.fretCount, clampedHandPosition + effectiveComfortSpan)

  return (
    <div className="fretboard-trainer">
      {/* Compact Setup Bar */}
      <div className="card fb-setup-card">
        <div className="fb-setup-header">
          <div>
            <h2 style={{ margin: 0 }}>{item.title}</h2>
            <span className="tune-meta">
              {[item.tuneType, item.key].filter(Boolean).join(' · ')}
              {parsedTune.barCount > 0 && ` · ${parsedTune.barCount} bars`}
            </span>
          </div>

          <button
            type="button"
            className={showAdvanced || hasAdvancedOverrides ? 'secondary toggled' : 'secondary'}
            onClick={() => setShowAdvanced((prev) => !prev)}
            aria-expanded={showAdvanced}
          >
            {showAdvanced ? <><IconSettings size={14} /> Hide Advanced</> : <><IconSettings size={14} /> Advanced</>}
          </button>
        </div>

        <div className="fretboard-controls">
          <label>
            Instrument
            <select
              value={prefs.instrumentId}
              onChange={(e) => handleInstrumentChange(e.target.value)}
            >
              {INSTRUMENT_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
              <option value="custom">Custom Tuning…</option>
            </select>
          </label>

          {prefs.instrumentId !== 'custom' && activePreset && (
            <label>
              Tuning
              <select
                value={prefs.tuningId}
                onChange={(e) => updatePrefs({ tuningId: e.target.value })}
              >
                {activePreset.tunings.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="fb-control-group">
            <span className="fb-control-label">Fingers</span>
            <div className="fb-segmented" role="group" aria-label="Fingers used on fretboard">
              {([2, 3, 4] as FingerCount[]).map((count) => (
                <button
                  key={count}
                  type="button"
                  className={prefs.fingers === count ? 'toggled' : ''}
                  aria-pressed={prefs.fingers === count}
                  onClick={() => updatePrefs({ fingers: count })}
                >
                  {count}
                </button>
              ))}
            </div>
          </div>
        </div>

        {showAdvanced && (
          <div className="fb-advanced-panel">
            <div className="fretboard-controls" style={{ marginTop: 0 }}>
              <label>
                Hand Span
                <select
                  value={prefs.comfortSpanOverride === null ? 'auto' : String(effectiveComfortSpan)}
                  onChange={(e) =>
                    updatePrefs({
                      comfortSpanOverride: e.target.value === 'auto' ? null : Number(e.target.value),
                    })
                  }
                >
                  <option value="auto">{`Auto (${defaultComfortSpan + 1} frets)`}</option>
                  {Array.from(
                    { length: MAX_COMFORT_SPAN - MIN_COMFORT_SPAN + 1 },
                    (_, idx) => idx + MIN_COMFORT_SPAN,
                  ).map((span) => (
                    <option key={span} value={span}>
                      {`${span + 1} frets (${span === 1 ? '1 semitone' : `${span} semitones`})`}
                    </option>
                  ))}
                </select>
              </label>

              <label>
                Octave Fit
                <select
                  value={prefs.octaveAlignment}
                  onChange={(e) => updatePrefs({ octaveAlignment: e.target.value as OctaveAlignmentMode })}
                >
                  <option value="auto">{`Auto (${autoOctaveShift === 0 ? 'Written' : `${autoOctaveShift > 0 ? '+' : ''}${autoOctaveShift} Oct`})`}</option>
                  <option value="0">Written octave</option>
                  <option value="-1">-1 Octave</option>
                  <option value="1">+1 Octave</option>
                  <option value="-2">-2 Octaves</option>
                </select>
              </label>

              {prefs.instrumentId !== 'custom' && (
                <button
                  type="button"
                  className="secondary"
                  onClick={customizeCurrentPreset}
                >
                  <IconEdit size={14} /> Edit Custom Tuning
                </button>
              )}
            </div>

            {prefs.instrumentId === 'custom' && (
              <div className="fb-custom-editor">
                <div className="fb-custom-header">
                  <strong>Custom Tuning ({prefs.customTuning.strings.length} strings, low → high)</strong>
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                    <label style={{ flexDirection: 'row', alignItems: 'center', gap: '0.35rem' }}>
                      <input
                        type="checkbox"
                        checked={prefs.customTuning.fretless}
                        onChange={(e) =>
                          updatePrefs({ customTuning: { ...prefs.customTuning, fretless: e.target.checked } })
                        }
                      />
                      Fretless
                    </label>
                    <label style={{ flexDirection: 'row', alignItems: 'center', gap: '0.35rem' }}>
                      Pos 1 starts
                      <select
                        value={prefs.customTuning.basePositionFret ?? 1}
                        onChange={(e) =>
                          updatePrefs({
                            customTuning: {
                              ...prefs.customTuning,
                              basePositionFret: Number(e.target.value),
                            },
                          })
                        }
                      >
                        <option value={1}>Fret 1</option>
                        <option value={2}>Fret 2 (5ths / Irish modal)</option>
                      </select>
                    </label>
                    <label style={{ flexDirection: 'row', alignItems: 'center', gap: '0.35rem' }}>
                      Spacing
                      <select
                        value={prefs.customTuning.spanMode}
                        onChange={(e) =>
                          updatePrefs({
                            customTuning: { ...prefs.customTuning, spanMode: e.target.value as SpanMode },
                          })
                        }
                      >
                        <option value="one-per-fret">1 fret / finger</option>
                        <option value="fifths-short">Short-scale 5ths</option>
                      </select>
                    </label>
                    <button
                      type="button"
                      className="secondary"
                      disabled={prefs.customTuning.strings.length >= MAX_CUSTOM_STRINGS}
                      onClick={addCustomString}
                    >
                      + String
                    </button>
                  </div>
                </div>
                <div className="fb-custom-strings">
                  {prefs.customTuning.strings.map((midi, idx) => (
                    <div key={idx} className="fb-string-chip">
                      <span className="tune-meta">S{idx + 1}</span>
                      <button
                        type="button"
                        className="secondary"
                        aria-label={`Lower string ${idx + 1}`}
                        onClick={() => updateCustomString(idx, -1)}
                      >
                        −
                      </button>
                      <strong>{midiToNoteName(midi)}</strong>
                      <button
                        type="button"
                        className="secondary"
                        aria-label={`Raise string ${idx + 1}`}
                        onClick={() => updateCustomString(idx, 1)}
                      >
                        +
                      </button>
                      {prefs.customTuning.strings.length > MIN_CUSTOM_STRINGS && (
                        <button
                          type="button"
                          className="secondary"
                          aria-label={`Remove string ${idx + 1}`}
                          onClick={() => removeCustomString(idx)}
                        >
                          ×
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Sticky Fretboard Stage */}
      <div className="card fb-sticky-stage">
        <div className="fb-transport-bar">
          <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap', alignItems: 'center' }}>
            {playbackStatus === 'playing' ? (
              <button type="button" onClick={pausePlayback}><IconPause size={14} /> Pause</button>
            ) : (
              <button type="button" onClick={startOrResumePlayback} disabled={evaluation.notes.length === 0}>
                {playbackStatus === 'paused' ? <><IconPlay size={14} /> Resume</> : <><IconPlay size={14} /> Play</>}
              </button>
            )}
            <button
              type="button"
              className="secondary"
              onClick={stopPlayback}
              disabled={playbackStatus === 'stopped'}
            >
              ■ Stop
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => jumpToNote(safeNoteIndex - 1)}
              disabled={safeNoteIndex <= 0}
            >
              ← Note
            </button>
            <button
              type="button"
              className="secondary"
              onClick={() => jumpToNote(safeNoteIndex + 1)}
              disabled={safeNoteIndex >= evaluation.notes.length - 1}
            >
              Note →
            </button>
            <label className="fb-tempo-control">
              <span>{bpm} BPM</span>
              <input
                type="range"
                min={40}
                max={180}
                value={bpm}
                onChange={(e) => {
                  if (playbackStatus !== 'stopped') stopPlayback()
                  setBpm(Number(e.target.value))
                }}
              />
            </label>
          </div>

          <div className="fb-hand-control" role="group" aria-label="Hand position on neck">
            <button
              type="button"
              className="secondary"
              aria-label="Move hand down one fret"
              disabled={clampedHandPosition <= 1}
              onClick={() => moveHandWindowTo(clampedHandPosition - 1)}
            >
              ←
            </button>
            <span className="fb-hand-readout">
              {posLabel} ({clampedHandPosition}–{winEndFret})
            </span>
            <button
              type="button"
              className="secondary"
              aria-label="Move hand up one fret"
              disabled={clampedHandPosition >= maxHandPosition}
              onClick={() => moveHandWindowTo(clampedHandPosition + 1)}
            >
              →
            </button>
            {clampedHandPosition !== instrument.basePositionFret && (
              <button
                type="button"
                className="secondary"
                onClick={() => moveHandWindowTo(instrument.basePositionFret)}
              >
                Pos 1
              </button>
            )}
          </div>
        </div>

        {audioError && <p className="error">{audioError}</p>}

        <FretboardSvg
          instrument={instrument}
          handPosition={clampedHandPosition}
          comfortSpan={effectiveComfortSpan}
          prefersFlats={parsedTune.prefersFlats}
          activeNote={activeNote}
          barNotes={activeBarNotes}
          onAuditionNote={auditionMidi}
          onSelectHandPosition={moveHandWindowTo}
        />

        <div className="fb-stage-footer">
          {activeNote && (
            <div className="fb-note-readout">
              <strong>
                {`${midiToNoteName(activeNote.midi)} (${spellMidiNote(activeNote.midi, parsedTune.prefersFlats)})`}
              </strong>
              <span className="tune-meta">
                Note {safeNoteIndex + 1}/{evaluation.notes.length} · Bar {activeNote.barIndex + 1}
              </span>
              {activeNote.positions.length === 0 ? (
                <span className="reach-text">Out of instrument range</span>
              ) : (
                <div className="fb-spot-chips">
                  {activeNote.positions.map((pos) => {
                    const isOutside = pos.status === 'out-of-position'
                    const isReach = pos.status === 'reach'
                    const chipClass = `fb-spot-chip ${isReach ? 'reach' : isOutside ? 'outside' : 'in-pos'}`
                    if (isOutside) {
                      return (
                        <button
                          key={`${pos.stringIndex}:${pos.fret}`}
                          type="button"
                          className={chipClass}
                          onClick={() => moveHandWindowTo(pos.fret)}
                          title={`Click to move your hand window to start at fret ${pos.fret}`}
                        >
                          {formatSpotDetail(pos)} ↗
                        </button>
                      )
                    }
                    return (
                      <span key={`${pos.stringIndex}:${pos.fret}`} className={chipClass}>
                        {formatSpotDetail(pos)}
                      </span>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          <div className="fb-legend-row">
            <span className="fb-legend-item">
              <span className="fb-dot fb-dot-pos1" /> In hand window
            </span>
            <span className="fb-legend-item">
              <span className="fb-dot fb-dot-reach" /> Reach
            </span>
            <span className="fb-legend-item">
              <span className="fb-dot fb-dot-outside" /> Elsewhere on neck (click chip or fret # to move window)
            </span>
            <label className="fb-bar-toggle">
              <input
                type="checkbox"
                checked={prefs.showBarContext}
                onChange={(e) => updatePrefs({ showBarContext: e.target.checked })}
              />
              Show current bar notes
            </label>
          </div>
        </div>
      </div>

      {/* Sheet Music */}
      <div className="card">
        <div className="fb-sheet-header">
          <div>
            <h3 style={{ margin: 0 }}>Sheet Music</h3>
            <span className="tune-meta">
              {`From ${posLabel} (frets ${clampedHandPosition}–${winEndFret}): `}
              {evaluation.reachCount === 0 &&
              evaluation.outOfPositionCount === 0 &&
              evaluation.unplayableCount === 0
                ? `all ${evaluation.inPositionCount} notes fit comfortably`
                : [
                    `${evaluation.inPositionCount} in window`,
                    evaluation.reachCount > 0 ? `${evaluation.reachCount} reach` : '',
                    evaluation.outOfPositionCount > 0
                      ? `${evaluation.outOfPositionCount} outside window`
                      : '',
                    evaluation.unplayableCount > 0
                      ? `${evaluation.unplayableCount} out of range`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
            </span>
          </div>
        </div>

        <div className="sheet-music" ref={sheetRef} />
        <p className="tune-meta" style={{ marginTop: '0.4rem', marginBottom: 0 }}>
          Click any note on the staff to see every string and fret where it can be played. Slide your hand window above to check what fits in another position.
        </p>
      </div>
    </div>
  )
}

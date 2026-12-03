import { useEffect, useMemo, useRef, useState } from 'react'
import abcjs from 'abcjs'
import { fixAbcRepeats } from '../services/abcTools'
import { anchorTimerToAudio, ensureAudioContextReady, waitForAudioClock } from '../services/audioClock'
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
  type ShiftSensitivity,
  type SpanMode,
} from '../services/fretboardInstruments'
import { mapTuneToFretboard, type MappedNote, type PositionSegment } from '../services/fretboardMapper'
import { annotateSheetMusicSvg } from '../services/fretboardStaffOverlay'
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
  shiftSensitivity: ShiftSensitivity
  octaveAlignment: OctaveAlignmentMode
}

const PREFS_STORAGE_KEY = 'sessionapp.fretboard-prefs'

const DEFAULT_PREFS: FretboardPrefs = {
  instrumentId: 'mandolin',
  tuningId: 'gdae',
  customTuning: DEFAULT_CUSTOM_TUNING,
  fingers: 4,
  comfortSpanOverride: null,
  shiftSensitivity: 'balanced',
  octaveAlignment: 'auto',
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

  const mapped = useMemo(
    () =>
      mapTuneToFretboard(parsedTune.notes, {
        instrument,
        fingers: prefs.fingers,
        comfortSpan: effectiveComfortSpan,
        shiftSensitivity: prefs.shiftSensitivity,
        octaveShift: effectiveOctaveShift,
      }),
    [
      parsedTune.notes,
      instrument,
      prefs.fingers,
      effectiveComfortSpan,
      prefs.shiftSensitivity,
      effectiveOctaveShift,
    ],
  )

  const mappedRef = useRef(mapped)
  mappedRef.current = mapped
  const instrumentRef = useRef(instrument)
  instrumentRef.current = instrument

  const safeNoteIndex = mapped.notes.length > 0 ? Math.min(activeNoteIndex, mapped.notes.length - 1) : 0
  const activeNote: MappedNote | null = mapped.notes[safeNoteIndex] ?? null

  const activeSegment: PositionSegment | null = useMemo(() => {
    if (!activeNote) return null
    return (
      mapped.segments.find(
        (s) => activeNote.index >= s.startNoteIndex && activeNote.index <= s.endNoteIndex,
      ) ?? null
    )
  }, [mapped.segments, activeNote])

  const activeSegmentNotes = useMemo(() => {
    if (!activeSegment) return []
    return mapped.notes.slice(activeSegment.startNoteIndex, activeSegment.endNoteIndex + 1)
  }, [mapped.notes, activeSegment])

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
    const renderAbcText = `%%staffsep 92\n%%sysstaffsep 92\n${engravedAbc}`
    const visualObj = abcjs.renderAbc(host, renderAbcText, {
      responsive: 'resize',
      add_classes: true,
      stafftopmargin: 28,
      paddingbottom: 36,
      clickListener: (abcElem) => {
        if (abcElem.rest) return
        const startChar = typeof abcElem.startChar === 'number' ? abcElem.startChar : -1
        const idx = mappedRef.current.notes.findIndex((n) => n.startChar === startChar)
        if (idx !== -1) {
          setActiveNoteIndex(idx)
          const clickedNote = mappedRef.current.notes[idx]
          if (clickedNote && !clickedNote.unplayable) auditionMidi(clickedNote.midi)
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
    const initialBpm = naturalBpm > 0 ? Math.min(180, Math.max(40, Math.round(naturalBpm * 0.75))) : 90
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

  // Overlay fret, finger, shift brackets, and reach markers directly onto the sheet music SVG
  useEffect(() => {
    const svg = sheetRef.current?.querySelector('svg') as SVGSVGElement | null
    annotateSheetMusicSvg(
      svg,
      noteElsRef.current,
      mapped,
      instrument.strings,
      instrument.basePositionFret,
      effectiveComfortSpan,
    )
  }, [mapped, instrument.strings, instrument.basePositionFret, effectiveComfortSpan])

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
            const idx = mappedRef.current.notes.findIndex((n) => n.startChar === ev.startChar)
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
    if (mapped.notes.length === 0) return
    if (playbackStatus !== 'stopped') stopPlayback()
    const clamped = Math.max(0, Math.min(mapped.notes.length - 1, index))
    setActiveNoteIndex(clamped)
    const target = mapped.notes[clamped]
    if (sound && target && !target.unplayable) {
      auditionMidi(target.midi)
    }
  }

  function jumpToAdjacentShift(direction: -1 | 1) {
    if (mapped.segments.length === 0) return
    const currentSegIdx = activeSegment ? activeSegment.id : 0
    const nextSegIdx = Math.max(0, Math.min(mapped.segments.length - 1, currentSegIdx + direction))
    const seg = mapped.segments[nextSegIdx]
    if (seg) jumpToNote(seg.startNoteIndex, true)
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

  const activePreset = INSTRUMENT_PRESETS.find((p) => p.id === prefs.instrumentId)
  const hasAdvancedOverrides =
    prefs.comfortSpanOverride !== null ||
    prefs.shiftSensitivity !== 'balanced' ||
    prefs.octaveAlignment !== 'auto'

  const currentNoteDisplay = activeNote
    ? {
        name: `${midiToNoteName(activeNote.midi)} (${spellMidiNote(activeNote.midi, parsedTune.prefersFlats)})`,
        stringLabel:
          activeNote.stringIndex >= 0
            ? `${midiToNoteName(instrument.strings[activeNote.stringIndex])} string`
            : 'Out of range',
        fretLabel:
          activeNote.fret < 0
            ? '—'
            : activeNote.fret === 0
              ? 'Open'
              : `${instrument.fretless ? 'Pos' : 'Fret'} ${activeNote.fret}`,
        fingerLabel:
          activeNote.unplayable
            ? 'Unplayable'
            : activeNote.fret === 0
              ? 'Open'
              : `Finger ${activeNote.finger}${activeNote.isStretch ? ' (Reach)' : ''}`,
      }
    : null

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
            {showAdvanced ? '⚙ Hide Advanced' : '⚙ Advanced'}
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
                Shift Strategy
                <select
                  value={prefs.shiftSensitivity}
                  onChange={(e) => updatePrefs({ shiftSensitivity: e.target.value as ShiftSensitivity })}
                >
                  <option value="stay">Prefer staying in Pos 1</option>
                  <option value="balanced">Balanced (shift for phrases)</option>
                  <option value="shift">Shift early to avoid reaches</option>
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
                  ✎ Edit Custom Tuning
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
              <button type="button" onClick={pausePlayback}>⏸ Pause</button>
            ) : (
              <button type="button" onClick={startOrResumePlayback} disabled={mapped.notes.length === 0}>
                {playbackStatus === 'paused' ? '▶ Resume' : '▶ Play'}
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
              disabled={safeNoteIndex >= mapped.notes.length - 1}
            >
              Note →
            </button>
            {mapped.segments.length > 1 && (
              <>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => jumpToAdjacentShift(-1)}
                  disabled={!activeSegment || activeSegment.id === 0}
                >
                  ← Shift
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => jumpToAdjacentShift(1)}
                  disabled={!activeSegment || activeSegment.id >= mapped.segments.length - 1}
                >
                  Shift →
                </button>
              </>
            )}
          </div>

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

        {audioError && <p className="error">{audioError}</p>}

        <FretboardSvg
          instrument={instrument}
          comfortSpan={effectiveComfortSpan}
          prefersFlats={parsedTune.prefersFlats}
          activeNote={activeNote}
          segmentNotes={activeSegmentNotes}
          onAuditionNote={auditionMidi}
        />

        <div className="fb-stage-footer">
          {currentNoteDisplay && activeNote && (
            <div className="fb-note-readout">
              <strong>{currentNoteDisplay.name}</strong>
              <span>{currentNoteDisplay.stringLabel}</span>
              <span>{currentNoteDisplay.fretLabel}</span>
              <span className={activeNote.isStretch ? 'reach-text' : ''}>
                {currentNoteDisplay.fingerLabel}
              </span>
              {activeSegment && (
                <span className="fb-inline-summary">
                  · {activeSegment.summary}
                </span>
              )}
            </div>
          )}

          <div className="fb-legend-row">
            <span className="fb-legend-item">
              <span className="fb-dot fb-dot-pos1" /> In Pos 1
            </span>
            <span className="fb-legend-item">
              <span className="fb-dot fb-dot-shift" /> Shifted hand
            </span>
            <span className="fb-legend-item">
              <span className="fb-dot fb-dot-reach" /> Reach (stretch)
            </span>
            {mapped.unplayableCount > 0 && (
              <span className="fb-stat-pill fb-stat-warn">
                {mapped.unplayableCount} out of range (adjust Octave Fit in Advanced)
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Sheet Music with Directly Aligned Fret, Finger & Shift Overlays */}
      <div className="card">
        <div className="fb-sheet-header">
          <div>
            <h3 style={{ margin: 0 }}>Sheet Music &amp; Fingerings</h3>
            <span className="tune-meta">
              {mapped.totalShifts === 0 && mapped.totalReaches === 0
                ? 'Whole tune fits comfortably in Position 1'
                : [
                    `${mapped.totalShifts} ${mapped.totalShifts === 1 ? 'shift' : 'shifts'}`,
                    `${mapped.totalReaches} ${mapped.totalReaches === 1 ? 'reach' : 'reaches'}`,
                    mapped.baselineStretchesAvoided > 0
                      ? `shifting saves ${mapped.baselineStretchesAvoided} Pos-1 ${mapped.baselineStretchesAvoided === 1 ? 'stretch' : 'stretches'}`
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
            </span>
          </div>

          {mapped.segments.length > 1 && (
            <div className="fb-quick-jumps" aria-label="Jump to hand position">
              {mapped.segments.map((seg) => {
                const isActive = activeSegment?.id === seg.id
                const isShifted = seg.handPosition !== instrument.basePositionFret
                const label = formatPositionLabel(seg.handPosition, instrument.basePositionFret)
                return (
                  <button
                    key={seg.id}
                    type="button"
                    className={`fb-jump-chip ${isActive ? 'active' : ''} ${isShifted ? 'shifted' : ''}`}
                    onClick={() => jumpToNote(seg.startNoteIndex, true)}
                    title={seg.summary}
                  >
                    {isShifted ? `↗ ${label}` : label} (b.{seg.startBar + 1}
                    {seg.endBar > seg.startBar ? `–${seg.endBar + 1}` : ''})
                  </button>
                )
              })}
            </div>
          )}
        </div>

        <div className="sheet-music fb-annotated-sheet" ref={sheetRef} />
        <p className="tune-meta" style={{ marginTop: '0.4rem', marginBottom: 0 }}>
          Click any note on the staff (or any fret on the neck above) to jump to it and hear it.
        </p>
      </div>
    </div>
  )
}

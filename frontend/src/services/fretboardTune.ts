import abcjs from 'abcjs'
import { fixAbcRepeats } from './abcTools'
import { prefersFlats } from './noteSpelling'

export interface TuneScoreNote {
  /** Sequential index across the written score, starting at 0. */
  index: number
  /** Zero-based bar index in the written score. */
  barIndex: number
  /** Sounding MIDI pitch at written register (before any instrument octave shift). */
  midi: number
  /** True when this note continues a tie from the preceding note. */
  isTieContinuation: boolean
  /** Character offset in `engravedAbc` for matching abcjs TimingCallbacks and click events. */
  startChar: number
  endChar: number
}

export interface ParsedFretboardTune {
  engravedAbc: string
  prefersFlats: boolean
  notes: TuneScoreNote[]
  barCount: number
}

/**
 * Extracts ordered melody notes and bar boundaries from an already-parsed
 * `abcjs.TuneObject` (after `setUpAudio({})` has populated `midiPitches`).
 */
export function extractNotesFromVisualObj(
  visualObj: abcjs.TuneObject,
  engravedAbc: string,
): ParsedFretboardTune {
  const notes: TuneScoreNote[] = []
  let currentBarIndex = 0
  let currentBarHasNotes = false
  let lastMidi: number | null = null

  for (const line of visualObj.lines ?? []) {
    const primaryStaff = line.staff?.[0]
    const primaryVoice = primaryStaff?.voices?.[0]
    if (!primaryVoice) continue

    for (const rawEl of primaryVoice) {
      const el = rawEl as abcjs.AbcElem
      if (el.el_type === 'bar') {
        if (currentBarHasNotes) {
          currentBarIndex += 1
          currentBarHasNotes = false
        }
        continue
      }

      if (el.el_type !== 'note' || el.rest) continue

      const pitches = el.midiPitches?.map((p) => p.pitch) ?? []
      const isEndTie = Boolean(el.pitches?.some((p) => p.endTie))

      let midi: number | null = null
      if (pitches.length > 0) {
        // For bracketed double-stops/chords (e.g. [DA]), take the upper melody pitch.
        midi = Math.max(...pitches)
      } else if (isEndTie && lastMidi !== null) {
        // abcjs merges tied continuation durations into the tie opener and leaves
        // the continuation's midiPitches array empty.
        midi = lastMidi
      }

      if (midi === null) continue

      notes.push({
        index: notes.length,
        barIndex: currentBarIndex,
        midi,
        isTieContinuation: isEndTie && pitches.length === 0,
        startChar: typeof el.startChar === 'number' ? el.startChar : -1,
        endChar: typeof el.endChar === 'number' ? el.endChar : -1,
      })

      lastMidi = midi
      currentBarHasNotes = true
    }
  }

  const barCount = notes.length === 0 ? 0 : notes[notes.length - 1].barIndex + 1

  return {
    engravedAbc,
    prefersFlats: prefersFlats(engravedAbc),
    notes,
    barCount,
  }
}

/**
 * Parses an ABC string standalone (used in unit tests and offline analysis).
 */
export function parseFretboardTune(rawAbc: string): ParsedFretboardTune {
  const engravedAbc = fixAbcRepeats(rawAbc)
  const visualObj = abcjs.parseOnly(engravedAbc)[0]
  if (!visualObj) {
    return {
      engravedAbc,
      prefersFlats: prefersFlats(engravedAbc),
      notes: [],
      barCount: 0,
    }
  }
  visualObj.setUpAudio({})
  return extractNotesFromVisualObj(visualObj, engravedAbc)
}

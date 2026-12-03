import { midiToNoteName } from './pitchDetector'

export type FingerCount = 2 | 3 | 4

/**
 * How fingers distribute across semitones on the neck:
 * - 'one-per-fret': standard guitar/bouzouki/octave-mandolin spacing (each finger covers 1 fret).
 * - 'fifths-short': short-scale 5ths-tuned instruments (fiddle, mandolin, short-scale tenor banjo)
 *   where fingers 1–3 naturally cover two semitones each in lower positions.
 */
export type SpanMode = 'one-per-fret' | 'fifths-short'

export type ShiftSensitivity = 'stay' | 'balanced' | 'shift'

export type OctaveAlignmentMode = 'auto' | '0' | '-1' | '1' | '-2' | '2'

export interface TuningPreset {
  id: string
  label: string
  /** Open string MIDI pitches ordered from lowest-pitched string to highest-pitched string. */
  strings: number[]
  /** Optional override for which fret Position 1 starts on in this tuning. */
  basePositionFret?: number
}

export interface InstrumentPreset {
  id: string
  label: string
  fretless: boolean
  fretCount: number
  /** Default fret number where Position 1 starts (2 for 5ths/Irish-modal tunings, 1 for standard 4ths/guitar). */
  basePositionFret: number
  defaultSpanMode: SpanMode
  /** General MIDI program number used when previewing notes on this instrument. */
  midiProgram: number
  tunings: TuningPreset[]
}

export interface CustomTuningConfig {
  /** Open string MIDI pitches ordered low-to-high (2 to 8 strings). */
  strings: number[]
  fretless: boolean
  fretCount: number
  basePositionFret?: number
  spanMode: SpanMode
}

export const MIN_CUSTOM_STRINGS = 2
export const MAX_CUSTOM_STRINGS = 8
export const MIN_STRING_MIDI = 28 // E1
export const MAX_STRING_MIDI = 88 // E6
export const MIN_COMFORT_SPAN = 1
export const MAX_COMFORT_SPAN = 8

export const INSTRUMENT_PRESETS: InstrumentPreset[] = [
  {
    id: 'fiddle',
    label: 'Fiddle / Violin',
    fretless: true,
    fretCount: 14,
    basePositionFret: 2,
    defaultSpanMode: 'fifths-short',
    midiProgram: 110,
    tunings: [
      { id: 'gdae', label: 'Standard (GDAE)', strings: [55, 62, 69, 76] },
      { id: 'aeae', label: 'Cross-A (AEAE)', strings: [57, 64, 69, 76] },
      { id: 'gdgd', label: 'Sawmill / Cross-G (GDGD)', strings: [55, 62, 67, 74] },
      { id: 'ddad', label: "Dead Man's (DDAD)", strings: [50, 62, 69, 74] },
      { id: 'aeac#', label: 'Calico (AEAC#)', strings: [57, 64, 69, 73] },
    ],
  },
  {
    id: 'mandolin',
    label: 'Mandolin',
    fretless: false,
    fretCount: 17,
    basePositionFret: 2,
    defaultSpanMode: 'fifths-short',
    midiProgram: 25,
    tunings: [
      { id: 'gdae', label: 'Standard (GDAE)', strings: [55, 62, 69, 76] },
      { id: 'gdad', label: 'GDAD', strings: [55, 62, 69, 74] },
      { id: 'aeae', label: 'Cross-A (AEAE)', strings: [57, 64, 69, 76] },
    ],
  },
  {
    id: 'octave-mandolin',
    label: 'Octave Mandolin',
    fretless: false,
    fretCount: 19,
    basePositionFret: 2,
    defaultSpanMode: 'one-per-fret',
    midiProgram: 25,
    tunings: [
      { id: 'gdae', label: 'Standard (GDAE)', strings: [43, 50, 57, 64] },
      { id: 'gdad', label: 'Irish (GDAD)', strings: [43, 50, 57, 62] },
    ],
  },
  {
    id: 'tenor-banjo',
    label: 'Tenor Banjo',
    fretless: false,
    fretCount: 19,
    basePositionFret: 2,
    defaultSpanMode: 'fifths-short',
    midiProgram: 105,
    tunings: [
      { id: 'gdae', label: 'Irish (GDAE)', strings: [43, 50, 57, 64] },
      { id: 'cgda', label: 'Standard / Jazz (CGDA)', strings: [48, 55, 62, 69] },
      { id: 'dgbe', label: 'Chicago (DGBE)', strings: [50, 55, 59, 64], basePositionFret: 1 },
    ],
  },
  {
    id: 'bouzouki',
    label: 'Irish Bouzouki',
    fretless: false,
    fretCount: 20,
    basePositionFret: 2,
    defaultSpanMode: 'one-per-fret',
    midiProgram: 25,
    tunings: [
      { id: 'gdad', label: 'Irish (GDAD)', strings: [43, 50, 57, 62] },
      { id: 'gdae', label: 'Octave Mandolin (GDAE)', strings: [43, 50, 57, 64] },
      { id: 'adad', label: 'ADAD', strings: [45, 50, 57, 62] },
      { id: 'gdgd', label: 'GDGD', strings: [43, 50, 55, 62] },
    ],
  },
  {
    id: 'guitar',
    label: 'Guitar',
    fretless: false,
    fretCount: 20,
    basePositionFret: 1,
    defaultSpanMode: 'one-per-fret',
    midiProgram: 25,
    tunings: [
      { id: 'eadgbe', label: 'Standard (EADGBE)', strings: [40, 45, 50, 55, 59, 64] },
      { id: 'dadgad', label: 'DADGAD', strings: [38, 45, 50, 55, 57, 62], basePositionFret: 2 },
      { id: 'drop-d', label: 'Drop D (DADGBE)', strings: [38, 45, 50, 55, 59, 64] },
      { id: 'open-g', label: 'Open G (DGDGBD)', strings: [38, 43, 50, 55, 59, 62] },
      { id: 'open-d', label: 'Open D (DADF#AD)', strings: [38, 45, 50, 54, 57, 62] },
    ],
  },
]

export const DEFAULT_CUSTOM_TUNING: CustomTuningConfig = {
  strings: [55, 62, 69, 76],
  fretless: false,
  fretCount: 19,
  basePositionFret: 2,
  spanMode: 'one-per-fret',
}

/**
 * Returns how many additional frets above the index-finger base fret `P` fit
 * comfortably under the hand (inclusive range `[P, P + comfortSpan]`).
 */
export function getDefaultComfortSpan(fingers: FingerCount, spanMode: SpanMode): number {
  if (spanMode === 'one-per-fret') {
    return fingers - 1
  }
  // Short-scale 5ths-tuned fingerings: fingers 1–3 cover ~2 semitones each,
  // while pinky completes standard 1st position at fret 7 (span 6 from fret 1).
  if (fingers === 2) return 3
  if (fingers === 3) return 5
  return 6
}

export function clampComfortSpan(span: number): number {
  return Math.max(MIN_COMFORT_SPAN, Math.min(MAX_COMFORT_SPAN, Math.round(span)))
}

export function clampStringMidi(midi: number): number {
  return Math.max(MIN_STRING_MIDI, Math.min(MAX_STRING_MIDI, Math.round(midi)))
}

export function formatTuningStrings(strings: number[]): string {
  return strings.map((m) => midiToNoteName(m)).join(' · ')
}

export interface ResolvedInstrument {
  id: string
  label: string
  tuningLabel: string
  strings: number[]
  fretless: boolean
  fretCount: number
  /** Fret number where Position 1 starts (2 for Tenor Banjo, 1 for other instruments). */
  basePositionFret: number
  spanMode: SpanMode
  midiProgram: number
}

/**
 * Formats a human-readable position label (e.g. "Pos 1", "Pos 2", or "Half Pos")
 * from the index-finger base fret and the instrument's Position-1 starting fret.
 */
export function formatPositionLabel(baseFret: number, basePositionFret = 1): string {
  if (baseFret < basePositionFret) return 'Half Pos'
  return `Pos ${baseFret - basePositionFret + 1}`
}

/** Compact position tag for narrow tablature columns (e.g. "P1", "P4", "½"). */
export function formatShortPositionTag(baseFret: number, basePositionFret = 1): string {
  if (baseFret < basePositionFret) return '½'
  return `P${baseFret - basePositionFret + 1}`
}

export function resolveInstrument(
  instrumentId: string,
  tuningId: string,
  custom: CustomTuningConfig,
): ResolvedInstrument {
  if (instrumentId === 'custom') {
    const cleanStrings = custom.strings
      .slice(0, MAX_CUSTOM_STRINGS)
      .map(clampStringMidi)
    const strings = cleanStrings.length >= MIN_CUSTOM_STRINGS ? cleanStrings : DEFAULT_CUSTOM_TUNING.strings
    return {
      id: 'custom',
      label: 'Custom',
      tuningLabel: formatTuningStrings(strings),
      strings,
      fretless: custom.fretless,
      fretCount: Math.max(12, Math.min(24, Math.round(custom.fretCount))),
      basePositionFret: custom.basePositionFret === 2 ? 2 : 1,
      spanMode: custom.spanMode,
      midiProgram: custom.fretless ? 110 : 25,
    }
  }

  const preset = INSTRUMENT_PRESETS.find((p) => p.id === instrumentId) ?? INSTRUMENT_PRESETS[0]
  const tuning = preset.tunings.find((t) => t.id === tuningId) ?? preset.tunings[0]
  return {
    id: preset.id,
    label: preset.label,
    tuningLabel: tuning.label,
    strings: tuning.strings,
    fretless: preset.fretless,
    fretCount: preset.fretCount,
    basePositionFret: tuning.basePositionFret ?? preset.basePositionFret,
    spanMode: preset.defaultSpanMode,
    midiProgram: preset.midiProgram,
  }
}

/**
 * Finds the integer octave shift (-2..+2 octaves) that places the most tune notes
 * onto the instrument's neck with the lowest average fret height.
 *
 * Lower-pitched instruments (Guitar, Bouzouki, Irish Tenor Banjo) typically play
 * treble-clef ABC melodies an octave below written pitch, while Fiddle and Mandolin
 * play them at written pitch. Ties prefer 0, then -1, then +1.
 */
export function suggestOctaveShift(
  noteMidis: number[],
  strings: number[],
  fretCount: number,
): number {
  if (noteMidis.length === 0 || strings.length === 0) return 0

  const minOpen = Math.min(...strings)
  const maxOpen = Math.max(...strings)
  const maxReachable = maxOpen + fretCount
  const candidates = [0, -1, 1, -2, 2]

  let bestShift = 0
  let bestUnplayable = Infinity
  let bestAvgFret = Infinity

  for (const shift of candidates) {
    const semitones = shift * 12
    let unplayable = 0
    let fretSum = 0
    let playableCount = 0

    for (const rawMidi of noteMidis) {
      const midi = rawMidi + semitones
      if (midi < minOpen || midi > maxReachable) {
        unplayable += 1
        continue
      }
      // Best (lowest) fret on any string for this pitch
      let minFret = Infinity
      for (const open of strings) {
        const f = midi - open
        if (f >= 0 && f <= fretCount && f < minFret) {
          minFret = f
        }
      }
      if (!Number.isFinite(minFret)) {
        unplayable += 1
      } else {
        fretSum += minFret
        playableCount += 1
      }
    }

    const avgFret = playableCount > 0 ? fretSum / playableCount : Infinity
    const comfortableRegister = avgFret <= 6
    const bestComfortable = bestAvgFret <= 6
    // 1) Fewest unplayable notes always wins.
    // 2) Among shifts that keep the tune in the lower/middle neck (avgFret <= 6),
    //    prefer the earliest candidate (0, then -1, then +1) so we don't drop a guitar
    //    or bouzouki down two octaves onto the bass strings unnecessarily.
    // 3) Otherwise pick the lower average fret height.
    if (
      unplayable < bestUnplayable ||
      (unplayable === bestUnplayable && comfortableRegister && !bestComfortable) ||
      (unplayable === bestUnplayable && !comfortableRegister && !bestComfortable && avgFret < bestAvgFret - 0.5)
    ) {
      bestUnplayable = unplayable
      bestAvgFret = avgFret
      bestShift = shift
    }
  }

  return bestShift
}

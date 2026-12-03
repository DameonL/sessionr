import type {
  FingerCount,
  ResolvedInstrument,
  SpanMode,
} from './fretboardInstruments'
import type { TuneScoreNote } from './fretboardTune'

export type PositionStatus =
  | 'open'
  | 'in-position'
  | 'reach'
  | 'out-of-position'
  | 'unplayable'

export interface AccessiblePosition {
  /** Zero-based string index (0 = lowest-pitched string). */
  stringIndex: number
  /** Fret number (0 = open string). */
  fret: number
  /** How this spot relates to the player's currently selected hand position. */
  status: Exclude<PositionStatus, 'unplayable'>
  /** Finger number (0 = open, 1..fingers when reachable from current hand position, null otherwise). */
  finger: number | null
  /** Semitones/frets stretched outside the comfortable window (0 when open or in-position). */
  stretchAmount: number
}

export interface EvaluatedNote {
  index: number
  barIndex: number
  writtenMidi: number
  midi: number
  isTieContinuation: boolean
  startChar: number
  endChar: number
  /** All playable (string, fret) spots for this note on the neck, ordered lowest fret first. */
  positions: AccessiblePosition[]
  /** Best spot given the player's current hand position (null when out of instrument range). */
  bestPosition: AccessiblePosition | null
  /** Overall reachability status from the player's current hand position. */
  status: PositionStatus
}

export interface HandPositionEvaluation {
  notes: EvaluatedNote[]
  handPosition: number
  comfortSpan: number
  octaveShift: number
  inPositionCount: number
  reachCount: number
  outOfPositionCount: number
  unplayableCount: number
}

export function assignFinger(
  fret: number,
  handPosition: number,
  fingers: FingerCount,
  spanMode: SpanMode,
): number {
  if (fret <= 0) return 0
  const offset = Math.max(0, fret - handPosition)
  if (spanMode === 'one-per-fret') {
    return Math.min(fingers, 1 + offset)
  }
  return Math.min(fingers, 1 + Math.floor(offset / 2))
}

const STATUS_PRIORITY: Record<Exclude<PositionStatus, 'unplayable'>, number> = {
  open: 0,
  'in-position': 1,
  reach: 2,
  'out-of-position': 3,
}

/**
 * Returns every playable `(stringIndex, fret)` location for `midi` on `instrument`,
 * classified relative to the player's chosen `handPosition` and `comfortSpan`.
 */
export function findNotePositions(
  midi: number,
  instrument: ResolvedInstrument,
  handPosition: number,
  fingers: FingerCount,
  comfortSpan: number,
  maxStretch = 2,
): AccessiblePosition[] {
  const results: AccessiblePosition[] = []
  const upperComfort = handPosition + comfortSpan

  for (let s = 0; s < instrument.strings.length; s++) {
    const fret = midi - instrument.strings[s]
    if (fret < 0 || fret > instrument.fretCount) continue

    if (fret === 0) {
      results.push({
        stringIndex: s,
        fret: 0,
        status: 'open',
        finger: 0,
        stretchAmount: 0,
      })
      continue
    }

    if (fret >= handPosition && fret <= upperComfort) {
      results.push({
        stringIndex: s,
        fret,
        status: 'in-position',
        finger: assignFinger(fret, handPosition, fingers, instrument.spanMode),
        stretchAmount: 0,
      })
    } else if (fret > upperComfort && fret <= upperComfort + maxStretch) {
      results.push({
        stringIndex: s,
        fret,
        status: 'reach',
        finger: fingers,
        stretchAmount: fret - upperComfort,
      })
    } else if (handPosition >= 2 && maxStretch >= 1 && fret === handPosition - 1) {
      results.push({
        stringIndex: s,
        fret,
        status: 'reach',
        finger: 1,
        stretchAmount: 1,
      })
    } else {
      results.push({
        stringIndex: s,
        fret,
        status: 'out-of-position',
        finger: null,
        stretchAmount: 0,
      })
    }
  }

  // Prefer lower frets (and higher strings on ties) for display ordering.
  results.sort((a, b) => a.fret - b.fret || b.stringIndex - a.stringIndex)
  return results
}

function pickBestPosition(
  positions: AccessiblePosition[],
  handPosition: number,
): AccessiblePosition | null {
  if (positions.length === 0) return null

  return [...positions].sort((a, b) => {
    const priDiff = STATUS_PRIORITY[a.status] - STATUS_PRIORITY[b.status]
    if (priDiff !== 0) return priDiff
    // When shifted high up the neck (Pos >= base+3), prefer fretted in-position over open only if both exist?
    // Here open has priority 0, so open is always reachable; among same status prefer smaller stretch, then closer fret.
    if (a.stretchAmount !== b.stretchAmount) return a.stretchAmount - b.stretchAmount
    const distA = Math.abs(a.fret - handPosition)
    const distB = Math.abs(b.fret - handPosition)
    if (distA !== distB) return distA - distB
    return a.fret - b.fret
  })[0]
}

export interface EvaluateOptions {
  instrument: ResolvedInstrument
  handPosition: number
  fingers: FingerCount
  comfortSpan: number
  maxStretch?: number
  octaveShift?: number
}

/**
 * Evaluates every note of a tune against the player's selected instrument, tuning,
 * finger span, and hand position — showing all accessible spots on the neck for each note.
 */
export function evaluateTuneForHandPosition(
  scoreNotes: TuneScoreNote[],
  options: EvaluateOptions,
): HandPositionEvaluation {
  const {
    instrument,
    handPosition,
    fingers,
    comfortSpan,
    maxStretch = 2,
    octaveShift = 0,
  } = options

  let inPositionCount = 0
  let reachCount = 0
  let outOfPositionCount = 0
  let unplayableCount = 0

  const notes: EvaluatedNote[] = scoreNotes.map((sn) => {
    const midi = sn.midi + octaveShift * 12
    const positions = findNotePositions(
      midi,
      instrument,
      handPosition,
      fingers,
      comfortSpan,
      maxStretch,
    )
    const bestPosition = pickBestPosition(positions, handPosition)
    const status: PositionStatus = bestPosition ? bestPosition.status : 'unplayable'

    if (status === 'open' || status === 'in-position') inPositionCount += 1
    else if (status === 'reach') reachCount += 1
    else if (status === 'out-of-position') outOfPositionCount += 1
    else unplayableCount += 1

    return {
      index: sn.index,
      barIndex: sn.barIndex,
      writtenMidi: sn.midi,
      midi,
      isTieContinuation: sn.isTieContinuation,
      startChar: sn.startChar,
      endChar: sn.endChar,
      positions,
      bestPosition,
      status,
    }
  })

  return {
    notes,
    handPosition,
    comfortSpan,
    octaveShift,
    inPositionCount,
    reachCount,
    outOfPositionCount,
    unplayableCount,
  }
}

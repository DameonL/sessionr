import {
  formatPositionLabel,
  type FingerCount,
  type ResolvedInstrument,
  type ShiftSensitivity,
  type SpanMode,
} from './fretboardInstruments'
import type { TuneScoreNote } from './fretboardTune'

export interface MapperOptions {
  instrument: ResolvedInstrument
  fingers: FingerCount
  comfortSpan: number
  /** Extra frets reachable past comfortSpan with a stretch penalty (default 2). */
  maxStretch?: number
  shiftSensitivity?: ShiftSensitivity
  octaveShift?: number
}

export interface MappedNote {
  index: number
  barIndex: number
  /** Written MIDI pitch from the score. */
  writtenMidi: number
  /** Sounding MIDI pitch mapped onto the instrument after octaveShift. */
  midi: number
  isTieContinuation: boolean
  startChar: number
  endChar: number
  /** Zero-based string index (0 = lowest-pitched string), or -1 if unplayable. */
  stringIndex: number
  /** Fret number (0 = open string), or -1 if unplayable. */
  fret: number
  /** Base index-finger fret (1+) representing the current hand position. */
  handPosition: number
  /** Assigned finger: 0 = open string, 1..fingers = fretted finger. */
  finger: number
  /** True when the note lies outside [handPosition, handPosition + comfortSpan]. */
  isStretch: boolean
  /** Number of frets stretched outside the comfortable window. */
  stretchAmount: number
  /** True when this note's handPosition differs from the previous note's handPosition. */
  isShiftFromPrev: boolean
  /** True when the note pitch is outside the instrument's entire string/fret range. */
  unplayable: boolean
}

export interface PositionSegment {
  id: number
  handPosition: number
  startNoteIndex: number
  endNoteIndex: number
  startBar: number
  endBar: number
  noteCount: number
  reachCount: number
  /** How many notes in this segment would require a stretch if played from Position 1. */
  baselineStretchesAvoided: number
  /** Highest fret required in this segment if played from Position 1 (0 if none). */
  baselineMaxFret: number
  /** True when staying in Pos 1 would exceed maxStretch on at least one note here. */
  baselineHasUnreachableStretch: boolean
  /** Human-readable explanation of why this position or shift is recommended. */
  summary: string
}

export interface FretboardMapResult {
  notes: MappedNote[]
  segments: PositionSegment[]
  totalShifts: number
  totalReaches: number
  unplayableCount: number
  /** Total Position-1 stretches avoided by shifting hand positions across the tune. */
  baselineStretchesAvoided: number
  comfortSpan: number
  octaveShift: number
}

interface CandidateState {
  stringIndex: number
  fret: number
  handPosition: number
  finger: number
  isStretch: boolean
  stretchAmount: number
  unplayable: boolean
  emissionCost: number
}

const SENSITIVITY_WEIGHTS: Record<ShiftSensitivity, { shiftCost: number; stretchCost: number }> = {
  stay: { shiftCost: 16, stretchCost: 8 },
  balanced: { shiftCost: 12, stretchCost: 15 },
  shift: { shiftCost: 8, stretchCost: 22 },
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

function positionHeightBias(pos: number, homeFret: number): number {
  if (pos >= homeFret) return (pos - homeFret) * 1.1
  // Positions below Position 1 (e.g. Half Position on Tenor Banjo at fret 1) carry a slight
  // preference bias so isolated 1st-fret accidentals stay in Position 1 as a backward reach.
  return (homeFret - pos) * 1.6
}

function buildCandidatesForNote(
  midi: number,
  instrument: ResolvedInstrument,
  fingers: FingerCount,
  comfortSpan: number,
  maxStretch: number,
  stretchCostWeight: number,
): CandidateState[] {
  const homeFret = instrument.basePositionFret
  const maxPos = Math.max(homeFret, instrument.fretCount - comfortSpan)
  const matches: Array<{ stringIndex: number; fret: number }> = []

  for (let s = 0; s < instrument.strings.length; s++) {
    const fret = midi - instrument.strings[s]
    if (fret >= 0 && fret <= instrument.fretCount) {
      matches.push({ stringIndex: s, fret })
    }
  }

  if (matches.length === 0) {
    // Allow unplayable notes to inherit any hand position without forcing a false shift.
    const fallback: CandidateState[] = []
    for (let pos = 1; pos <= maxPos; pos++) {
      fallback.push({
        stringIndex: -1,
        fret: -1,
        handPosition: pos,
        finger: 0,
        isStretch: false,
        stretchAmount: 0,
        unplayable: true,
        emissionCost: positionHeightBias(pos, homeFret),
      })
    }
    return fallback
  }

  const candidates: CandidateState[] = []
  for (const { stringIndex, fret } of matches) {
    if (fret === 0) {
      for (let pos = 1; pos <= maxPos; pos++) {
        // Slightly prefer fretted notes over open strings when already high up the neck
        // so high-position phrases stay consistent in tone and position.
        const highPosOpenPenalty = pos >= homeFret + 3 ? 1.2 : 0
        candidates.push({
          stringIndex,
          fret: 0,
          handPosition: pos,
          finger: 0,
          isStretch: false,
          stretchAmount: 0,
          unplayable: false,
          emissionCost: positionHeightBias(pos, homeFret) + highPosOpenPenalty,
        })
      }
      continue
    }

    for (let pos = 1; pos <= maxPos; pos++) {
      const upperComfort = pos + comfortSpan
      let isStretch = false
      let stretchAmount = 0

      if (fret >= pos && fret <= upperComfort) {
        isStretch = false
        stretchAmount = 0
      } else if (fret > upperComfort && fret <= upperComfort + maxStretch) {
        isStretch = true
        stretchAmount = fret - upperComfort
      } else if (pos >= 2 && maxStretch >= 1 && fret === pos - 1) {
        // Index finger reaching back 1 fret without shifting the whole hand down
        isStretch = true
        stretchAmount = 1
      } else {
        continue
      }

      const finger = assignFinger(fret, pos, fingers, instrument.spanMode)
      const heightBias = positionHeightBias(pos, homeFret)
      const stretchPenalty = stretchAmount * stretchCostWeight
      // Prefer lower fret positions (e.g. fret 2 on E string over fret 9 on A string)
      const fretCost = fret * 0.55

      candidates.push({
        stringIndex,
        fret,
        handPosition: pos,
        finger,
        isStretch,
        stretchAmount,
        unplayable: false,
        emissionCost: heightBias + stretchPenalty + fretCost,
      })
    }
  }

  return candidates
}

function transitionCost(
  prev: CandidateState,
  curr: CandidateState,
  prevBar: number,
  currBar: number,
  isTieContinuation: boolean,
  shiftBaseCost: number,
): number {
  if (isTieContinuation && !prev.unplayable && !curr.unplayable) {
    if (prev.stringIndex !== curr.stringIndex || prev.fret !== curr.fret) {
      return 1e6
    }
  }

  let cost = 0
  if (prev.handPosition !== curr.handPosition) {
    const distance = Math.abs(curr.handPosition - prev.handPosition)
    let shiftCost = shiftBaseCost + distance * 1.1
    // Shifting while an open string sounds is far smoother in practice.
    if (prev.fret === 0 || curr.fret === 0) {
      shiftCost *= 0.6
    }
    // Slight preference for placing shifts on bar/phrase boundaries.
    if (currBar !== prevBar) {
      shiftCost *= 0.85
    }
    cost += shiftCost
  }

  if (!prev.unplayable && !curr.unplayable) {
    cost += Math.abs(curr.stringIndex - prev.stringIndex) * 0.5
    if (
      prev.handPosition === curr.handPosition &&
      prev.fret > 0 &&
      curr.fret > 0 &&
      prev.fret !== curr.fret &&
      prev.finger === curr.finger
    ) {
      cost += 1.5
    }
  }

  return cost
}

/**
 * Evaluates how a single note would behave if the player forced themselves
 * to stay in Position 1 (`handPosition = instrument.basePositionFret`) for the entire tune.
 */
function positionOneNoteStats(
  midi: number,
  instrument: ResolvedInstrument,
  comfortSpan: number,
): { stretch: number; bestFret: number; unplayable: boolean } {
  const homeFret = instrument.basePositionFret
  let bestFret = -1
  let bestStretch = Infinity

  for (let s = 0; s < instrument.strings.length; s++) {
    const fret = midi - instrument.strings[s]
    if (fret < 0 || fret > instrument.fretCount) continue
    const stretch =
      fret === 0
        ? 0
        : fret < homeFret
          ? homeFret - fret
          : Math.max(0, fret - (homeFret + comfortSpan))
    if (stretch < bestStretch || (stretch === bestStretch && fret < bestFret)) {
      bestStretch = stretch
      bestFret = fret
    }
  }

  if (bestFret === -1) {
    return { stretch: 0, bestFret: 0, unplayable: true }
  }
  return { stretch: bestStretch, bestFret, unplayable: false }
}

function formatSegmentSummary(
  seg: Omit<PositionSegment, 'summary'>,
  comfortSpan: number,
  basePositionFret: number,
): string {
  const fretRange = `${seg.handPosition}–${seg.handPosition + comfortSpan}`
  const posLabel = formatPositionLabel(seg.handPosition, basePositionFret)
  const barRange =
    seg.startBar === seg.endBar
      ? `bar ${seg.startBar + 1}`
      : `bars ${seg.startBar + 1}–${seg.endBar + 1}`

  if (seg.handPosition === basePositionFret) {
    if (seg.reachCount === 0) {
      return `${posLabel} (frets ${fretRange}) covers ${barRange} comfortably.`
    }
    const noun = seg.reachCount === 1 ? 'reach' : 'reaches'
    return `Stay in ${posLabel} (frets ${fretRange}, ${barRange}) with ${seg.reachCount} brief ${noun} instead of shifting.`
  }

  if (seg.handPosition < basePositionFret) {
    return `Drop to ${posLabel} (frets ${fretRange}) for ${barRange} to cover frequent 1st-fret notes.`
  }

  if (seg.baselineHasUnreachableStretch) {
    return `Shift to ${posLabel} (frets ${fretRange}) for ${barRange}: reaches fret ${seg.baselineMaxFret}, out of Position 1 range.`
  }
  if (seg.baselineStretchesAvoided > 0) {
    const noun = seg.baselineStretchesAvoided === 1 ? 'stretch' : 'stretches'
    return `Shift to ${posLabel} (frets ${fretRange}) for ${barRange}: avoids ${seg.baselineStretchesAvoided} Position-1 ${noun} up to fret ${seg.baselineMaxFret}.`
  }
  return `${posLabel} (frets ${fretRange}) across ${barRange}.`
}

/**
 * Maps a tune's score notes onto the configured instrument, tuning, and finger count
 * using Viterbi dynamic programming, balancing hand-position stability against stretches.
 */
export function mapTuneToFretboard(
  scoreNotes: TuneScoreNote[],
  options: MapperOptions,
): FretboardMapResult {
  const {
    instrument,
    fingers,
    comfortSpan,
    maxStretch = 2,
    shiftSensitivity = 'balanced',
    octaveShift = 0,
  } = options

  if (scoreNotes.length === 0) {
    return {
      notes: [],
      segments: [],
      totalShifts: 0,
      totalReaches: 0,
      unplayableCount: 0,
      baselineStretchesAvoided: 0,
      comfortSpan,
      octaveShift,
    }
  }

  const weights = SENSITIVITY_WEIGHTS[shiftSensitivity]
  const layers = scoreNotes.map((n) =>
    buildCandidatesForNote(
      n.midi + octaveShift * 12,
      instrument,
      fingers,
      comfortSpan,
      maxStretch,
      weights.stretchCost,
    ),
  )

  const n = scoreNotes.length
  const dpCosts: number[][] = Array.from({ length: n }, (_, i) =>
    new Array<number>(layers[i].length).fill(Infinity),
  )
  const backPointers: number[][] = Array.from({ length: n }, (_, i) =>
    new Array<number>(layers[i].length).fill(-1),
  )

  for (let c = 0; c < layers[0].length; c++) {
    dpCosts[0][c] = layers[0][c].emissionCost
  }

  for (let i = 1; i < n; i++) {
    const prevLayer = layers[i - 1]
    const currLayer = layers[i]
    const prevBar = scoreNotes[i - 1].barIndex
    const currBar = scoreNotes[i].barIndex
    const isTie = scoreNotes[i].isTieContinuation

    for (let c = 0; c < currLayer.length; c++) {
      const curr = currLayer[c]
      let bestPrevCost = Infinity
      let bestPrevIdx = 0

      for (let p = 0; p < prevLayer.length; p++) {
        const prevCost = dpCosts[i - 1][p]
        if (!Number.isFinite(prevCost)) continue
        const total =
          prevCost +
          transitionCost(prevLayer[p], curr, prevBar, currBar, isTie, weights.shiftCost) +
          curr.emissionCost
        if (total < bestPrevCost) {
          bestPrevCost = total
          bestPrevIdx = p
        }
      }

      dpCosts[i][c] = bestPrevCost
      backPointers[i][c] = bestPrevIdx
    }
  }

  // Backtrack best state sequence
  const chosenIndices = new Array<number>(n).fill(0)
  let bestFinalCost = Infinity
  for (let c = 0; c < layers[n - 1].length; c++) {
    if (dpCosts[n - 1][c] < bestFinalCost) {
      bestFinalCost = dpCosts[n - 1][c]
      chosenIndices[n - 1] = c
    }
  }
  for (let i = n - 1; i > 0; i--) {
    chosenIndices[i - 1] = backPointers[i][chosenIndices[i]]
  }

  const mappedNotes: MappedNote[] = scoreNotes.map((sn, i) => {
    const chosen = layers[i][chosenIndices[i]]
    const prevPos = i > 0 ? layers[i - 1][chosenIndices[i - 1]].handPosition : chosen.handPosition
    return {
      index: sn.index,
      barIndex: sn.barIndex,
      writtenMidi: sn.midi,
      midi: sn.midi + octaveShift * 12,
      isTieContinuation: sn.isTieContinuation,
      startChar: sn.startChar,
      endChar: sn.endChar,
      stringIndex: chosen.stringIndex,
      fret: chosen.fret,
      handPosition: chosen.handPosition,
      finger: chosen.finger,
      isStretch: chosen.isStretch,
      stretchAmount: chosen.stretchAmount,
      isShiftFromPrev: i > 0 && chosen.handPosition !== prevPos,
      unplayable: chosen.unplayable,
    }
  })

  // Group into contiguous hand-position segments with Position-1 baseline comparison
  const segments: PositionSegment[] = []
  let segStart = 0

  while (segStart < mappedNotes.length) {
    const pos = mappedNotes[segStart].handPosition
    let segEnd = segStart
    while (segEnd + 1 < mappedNotes.length && mappedNotes[segEnd + 1].handPosition === pos) {
      segEnd += 1
    }

    let reachCount = 0
    let baselineStretchesAvoided = 0
    let baselineMaxFret = 0
    let baselineHasUnreachableStretch = false

    for (let i = segStart; i <= segEnd; i++) {
      const note = mappedNotes[i]
      if (note.isStretch) reachCount += 1

      if (pos !== instrument.basePositionFret && !note.unplayable) {
        const base = positionOneNoteStats(note.midi, instrument, comfortSpan)
        if (!base.unplayable && base.bestFret > baselineMaxFret) {
          baselineMaxFret = base.bestFret
        }
        if (base.stretch > 0 && !note.isStretch) {
          baselineStretchesAvoided += 1
        }
        if (base.stretch > maxStretch) {
          baselineHasUnreachableStretch = true
        }
      }
    }

    const baseSeg = {
      id: segments.length,
      handPosition: pos,
      startNoteIndex: segStart,
      endNoteIndex: segEnd,
      startBar: mappedNotes[segStart].barIndex,
      endBar: mappedNotes[segEnd].barIndex,
      noteCount: segEnd - segStart + 1,
      reachCount,
      baselineStretchesAvoided,
      baselineMaxFret,
      baselineHasUnreachableStretch,
    }
    segments.push({
      ...baseSeg,
      summary: formatSegmentSummary(baseSeg, comfortSpan, instrument.basePositionFret),
    })

    segStart = segEnd + 1
  }

  const totalShifts = Math.max(0, segments.length - 1)
  const totalReaches = mappedNotes.filter((m) => m.isStretch).length
  const unplayableCount = mappedNotes.filter((m) => m.unplayable).length
  const baselineStretchesAvoided = segments.reduce((sum, s) => sum + s.baselineStretchesAvoided, 0)

  return {
    notes: mappedNotes,
    segments,
    totalShifts,
    totalReaches,
    unplayableCount,
    baselineStretchesAvoided,
    comfortSpan,
    octaveShift,
  }
}

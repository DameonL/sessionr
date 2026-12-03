import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CUSTOM_TUNING,
  getDefaultComfortSpan,
  resolveInstrument,
} from './fretboardInstruments'
import { mapTuneToFretboard } from './fretboardMapper'
import type { TuneScoreNote } from './fretboardTune'

function makeNotes(midis: number[], notesPerBar = 4): TuneScoreNote[] {
  return midis.map((midi, index) => ({
    index,
    barIndex: Math.floor(index / notesPerBar),
    midi,
    isTieContinuation: false,
    startChar: index * 2,
    endChar: index * 2 + 1,
  }))
}

describe('fretboardMapper', () => {
  it('stays in Position 1 and marks a single high note as a Reach rather than shifting twice', () => {
    const mandolin = resolveInstrument('mandolin', 'gdae', DEFAULT_CUSTOM_TUNING)
    // E5(76=open), F#5(78=fret2), G5(79=fret3), A5(81=fret5), C#6(85=fret9, 1 fret reach above Pos 1 frets 2..8), A5, G5, F#5
    const notes = makeNotes([76, 78, 79, 81, 85, 81, 79, 78])
    const result = mapTuneToFretboard(notes, {
      instrument: mandolin,
      fingers: 4,
      comfortSpan: getDefaultComfortSpan(4, mandolin.spanMode), // 6 -> frets 2..8 in Pos 1
      shiftSensitivity: 'balanced',
    })

    expect(result.totalShifts).toBe(0)
    expect(result.totalReaches).toBe(1)
    expect(result.notes[4].fret).toBe(9)
    expect(result.notes[4].isStretch).toBe(true)
    expect(result.notes[4].handPosition).toBe(2)
  })

  it('shifts up to cover a sustained high passage cleanly and reports avoided Position-1 stretches', () => {
    const mandolin = resolveInstrument('mandolin', 'gdae', DEFAULT_CUSTOM_TUNING)
    // Bar 0: Pos 1 D5(74) E5(76) F#5(78) G5(79)
    // Bar 1-2: sustained high phrase A5(81) B5(83) C6(84) E6(88=fret 12, out of Pos 1 range) C6(84) B5(83) A5(81) B5(83)
    // Bar 3: back to Pos 1 G5(79) F#5(78) E5(76) D5(74)
    const notes = makeNotes([
      74, 76, 78, 79,
      81, 83, 84, 88,
      84, 83, 81, 83,
      79, 78, 76, 74,
    ])
    const result = mapTuneToFretboard(notes, {
      instrument: mandolin,
      fingers: 4,
      comfortSpan: getDefaultComfortSpan(4, mandolin.spanMode),
      shiftSensitivity: 'balanced',
    })

    expect(result.totalShifts).toBeGreaterThanOrEqual(2)
    const highSeg = result.segments.find((s) => s.handPosition > mandolin.basePositionFret)
    expect(highSeg).toBeDefined()
    expect(highSeg!.reachCount).toBe(0)
    expect(highSeg!.baselineStretchesAvoided).toBeGreaterThan(0)
    expect(highSeg!.baselineHasUnreachableStretch).toBe(true)
    expect(result.baselineStretchesAvoided).toBeGreaterThan(0)
  })

  it('reflects fewer fingers by shrinking comfortable span and triggering shifts or reaches earlier', () => {
    const guitar = resolveInstrument('guitar', 'eadgbe', DEFAULT_CUSTOM_TUNING)
    // On high E4 string (64): F#4(66=fret 2), G4(67=fret 3), G#4(68=fret 4), A4(69=fret 5).
    // With 4 fingers (comfortSpan 3 -> frets 1..4 or 2..5), frets 2..5 fit in a single position with 0 stretches.
    // With 2 fingers (comfortSpan 1 -> 2-fret window), frets 2..5 cannot fit without stretches or shifts.
    const notes = makeNotes([66, 67, 68, 69, 68, 67, 66, 67])

    const fourFingers = mapTuneToFretboard(notes, {
      instrument: guitar,
      fingers: 4,
      comfortSpan: getDefaultComfortSpan(4, guitar.spanMode), // 3 -> 4-fret window
      shiftSensitivity: 'balanced',
    })
    const twoFingers = mapTuneToFretboard(notes, {
      instrument: guitar,
      fingers: 2,
      comfortSpan: getDefaultComfortSpan(2, guitar.spanMode), // 1 -> 2-fret window
      shiftSensitivity: 'balanced',
    })

    expect(fourFingers.totalShifts + fourFingers.totalReaches).toBe(0)
    expect(twoFingers.totalShifts + twoFingers.totalReaches).toBeGreaterThan(0)
  })

  it('keeps tied continuation notes on the exact same string and fret', () => {
    const fiddle = resolveInstrument('fiddle', 'gdae', DEFAULT_CUSTOM_TUNING)
    const notes: TuneScoreNote[] = [
      { index: 0, barIndex: 0, midi: 69, isTieContinuation: false, startChar: 0, endChar: 1 },
      { index: 1, barIndex: 0, midi: 69, isTieContinuation: true, startChar: 2, endChar: 3 },
      { index: 2, barIndex: 0, midi: 71, isTieContinuation: false, startChar: 4, endChar: 5 },
      { index: 3, barIndex: 0, midi: 73, isTieContinuation: false, startChar: 6, endChar: 7 },
    ]

    const result = mapTuneToFretboard(notes, {
      instrument: fiddle,
      fingers: 4,
      comfortSpan: 6,
    })

    expect(result.notes[0].stringIndex).toBe(result.notes[1].stringIndex)
    expect(result.notes[0].fret).toBe(result.notes[1].fret)
  })

  it('marks out-of-range notes as unplayable without throwing', () => {
    const mandolin = resolveInstrument('mandolin', 'gdae', DEFAULT_CUSTOM_TUNING)
    // C3 (48) is below mandolin G3 (55)
    const notes = makeNotes([48, 62, 64, 66])
    const result = mapTuneToFretboard(notes, {
      instrument: mandolin,
      fingers: 4,
      comfortSpan: 6,
    })

    expect(result.unplayableCount).toBe(1)
    expect(result.notes[0].unplayable).toBe(true)
    expect(result.notes[0].stringIndex).toBe(-1)
    expect(result.notes[1].unplayable).toBe(false)
  })

  it('starts Tenor Banjo Position 1 on the 2nd fret and treats a brief 1st-fret accidental as a reach', () => {
    const banjo = resolveInstrument('tenor-banjo', 'gdae', DEFAULT_CUSTOM_TUNING)
    // With 3 fingers in fifths-short mode (comfortSpan 5), Pos 1 starts at fret 2 (covers frets 2..7).
    // On E4 string (64): F#4(66=fret 2), G4(67=fret 3), A4(69=fret 5), B4(71=fret 7), plus one accidental F4(65=fret 1).
    const notes = makeNotes([64, 66, 67, 69, 71, 65, 66, 64])
    const result = mapTuneToFretboard(notes, {
      instrument: banjo,
      fingers: 3,
      comfortSpan: getDefaultComfortSpan(3, banjo.spanMode), // 5 -> frets 2..7
      shiftSensitivity: 'balanced',
    })

    expect(result.totalShifts).toBe(0)
    expect(result.notes.every((n) => n.handPosition === 2)).toBe(true)
    expect(result.notes[4].fret).toBe(7)
    expect(result.notes[4].isStretch).toBe(false) // fret 7 fits comfortably in Pos 1 (2..7)
    expect(result.notes[5].fret).toBe(1)
    expect(result.notes[5].isStretch).toBe(true) // 1st-fret accidental is a backward reach from Pos 1
    expect(result.segments[0].summary).toContain('Pos 1 (frets 2–7')
  })

  it('shifts across all four notes of a high b-a-f#-b figure instead of stretching first and shifting last', () => {
    const bouzouki = resolveInstrument('bouzouki', 'gdae', DEFAULT_CUSTOM_TUNING)
    // "dB B2 | bafb | afec" (GDAE -1 octave): B3(59) d4(62) b4(71) a4(69) f#4(66) b4(71) a4(69) f#4(66) e4(64) c#4(61)
    const notes = makeNotes([62, 59, 59, 59, 71, 69, 66, 71, 69, 66, 64, 61])
    const result = mapTuneToFretboard(notes, {
      instrument: bouzouki,
      fingers: 4,
      comfortSpan: getDefaultComfortSpan(4, bouzouki.spanMode), // 3 -> 4-fret window
      shiftSensitivity: 'balanced',
    })

    // All 4 notes of b-a-f#-b (indices 4..7) should be covered in one shifted hand position (> Pos 1)
    const bafbPositions = result.notes.slice(4, 8).map((n) => n.handPosition)
    expect(new Set(bafbPositions).size).toBe(1)
    expect(bafbPositions[0]).toBeGreaterThan(bouzouki.basePositionFret)
  })
})

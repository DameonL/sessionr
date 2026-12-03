import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CUSTOM_TUNING,
  getDefaultComfortSpan,
  resolveInstrument,
} from './fretboardInstruments'
import {
  assignFinger,
  evaluateTuneForHandPosition,
  findNotePositions,
} from './fretboardMapper'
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

describe('fretboardMapper (accessible positions)', () => {
  it('lists every accessible string/fret spot for a note and classifies each against hand position', () => {
    const mandolin = resolveInstrument('mandolin', 'gdae', DEFAULT_CUSTOM_TUNING)
    // E5 (76) exists at E5 fret 0 (open), A4 fret 7 (in Pos 1: 2..8), D4 fret 14 (out of Pos 1)
    const spots = findNotePositions(76, mandolin, 2, 4, 6)
    expect(spots).toEqual([
      { stringIndex: 3, fret: 0, status: 'open', finger: 0, stretchAmount: 0 },
      { stringIndex: 2, fret: 7, status: 'in-position', finger: 3, stretchAmount: 0 },
      { stringIndex: 1, fret: 14, status: 'out-of-position', finger: null, stretchAmount: 0 },
    ])
  })

  it('classifies backward Fret-1 accidentals as reaches when Position 1 starts on Fret 2', () => {
    const banjo = resolveInstrument('tenor-banjo', 'gdae', DEFAULT_CUSTOM_TUNING)
    // F4 (65) on E4 string (64) is fret 1 -> 1-fret backward reach from Pos 1 (frets 2..7)
    const spots = findNotePositions(65, banjo, 2, 3, 5)
    expect(spots[0]).toEqual({
      stringIndex: 3,
      fret: 1,
      status: 'reach',
      finger: 1,
      stretchAmount: 1,
    })
  })

  it('shows how sliding hand position makes out-of-position high notes comfortable', () => {
    const bouzouki = resolveInstrument('bouzouki', 'gdae', DEFAULT_CUSTOM_TUNING)
    // b-a-f#-b in GDAE (-1 oct): B4(71=E7), A4(69=E5), F#4(66=E2/A9), B4(71=E7)
    const notes = makeNotes([71, 69, 66, 71])
    const comfortSpan = getDefaultComfortSpan(4, bouzouki.spanMode) // 3 -> 4-fret window

    // In Pos 1 (frets 2..5): b (E7) is a 2-fret reach, while A9 is out of position (E2 is in-position)
    const atPos1 = evaluateTuneForHandPosition(notes, {
      instrument: bouzouki,
      handPosition: 2,
      fingers: 4,
      comfortSpan,
    })
    expect(atPos1.notes[0].status).toBe('reach')
    expect(atPos1.notes[1].status).toBe('in-position')
    expect(atPos1.notes[2].status).toBe('in-position')

    // Sliding hand up to fret 5 (5..8): E7 and E5 are both in-position, and A9 is a 1-fret reach
    const atFret5 = evaluateTuneForHandPosition(notes, {
      instrument: bouzouki,
      handPosition: 5,
      fingers: 4,
      comfortSpan,
    })
    expect(atFret5.notes[0].status).toBe('in-position')
    expect(atFret5.notes[0].bestPosition).toMatchObject({ stringIndex: 3, fret: 7, finger: 3 })
    expect(atFret5.notes[1].status).toBe('in-position')
    expect(atFret5.outOfPositionCount).toBe(0)
  })

  it('assigns fingers cleanly for both one-per-fret and fifths-short modes', () => {
    expect(assignFinger(0, 2, 4, 'one-per-fret')).toBe(0)
    expect(assignFinger(5, 2, 4, 'one-per-fret')).toBe(4)
    expect(assignFinger(7, 2, 3, 'fifths-short')).toBe(3)
    expect(assignFinger(7, 2, 4, 'fifths-short')).toBe(3)
    expect(assignFinger(8, 2, 4, 'fifths-short')).toBe(4)
  })

  it('marks out-of-range notes as unplayable without throwing', () => {
    const mandolin = resolveInstrument('mandolin', 'gdae', DEFAULT_CUSTOM_TUNING)
    const notes = makeNotes([48, 62, 64, 66])
    const result = evaluateTuneForHandPosition(notes, {
      instrument: mandolin,
      handPosition: 2,
      fingers: 4,
      comfortSpan: 6,
    })

    expect(result.unplayableCount).toBe(1)
    expect(result.notes[0].status).toBe('unplayable')
    expect(result.notes[0].positions).toEqual([])
    expect(result.notes[1].status).toBe('open')
  })
})

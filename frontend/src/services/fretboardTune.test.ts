import { describe, expect, it } from 'vitest'
import { parseFretboardTune } from './fretboardTune'

describe('fretboardTune', () => {
  it('extracts melody MIDI pitches and bar indices while skipping leading repeat bars', () => {
    const abc = `X:1
T:Test Reel
M:4/4
L:1/8
K:D
|: DEFG A2Bc | d2ef gfed :|`

    const parsed = parseFretboardTune(abc)
    expect(parsed.barCount).toBe(2)
    expect(parsed.prefersFlats).toBe(false)
    expect(parsed.notes.map((n) => n.midi)).toEqual([
      62, 64, 66, 67, 69, 71, 73,
      74, 76, 78, 79, 78, 76, 74,
    ])
    expect(parsed.notes.slice(0, 7).every((n) => n.barIndex === 0)).toBe(true)
    expect(parsed.notes.slice(7).every((n) => n.barIndex === 1)).toBe(true)
  })

  it('preserves tied continuation notes with their sounding pitch', () => {
    const abc = `X:1
T:Tie Test
M:4/4
L:1/8
K:G
|: G2-G2 A2B2 | c2d2 e2f2 :|`

    const parsed = parseFretboardTune(abc)
    expect(parsed.notes[0].midi).toBe(67)
    expect(parsed.notes[0].isTieContinuation).toBe(false)
    expect(parsed.notes[1].midi).toBe(67)
    expect(parsed.notes[1].isTieContinuation).toBe(true)
    expect(parsed.notes[2].midi).toBe(69)
  })

  it('detects flat key signatures and skips rests', () => {
    const abc = `X:1
T:Flat Key Test
M:6/8
L:1/8
K:F
|: FGA B2 z | c2d cBA :|`

    const parsed = parseFretboardTune(abc)
    expect(parsed.prefersFlats).toBe(true)
    expect(parsed.notes.map((n) => n.midi)).toEqual([65, 67, 69, 70, 72, 74, 72, 70, 69])
  })

  it('returns empty notes gracefully for empty ABC input', () => {
    const parsed = parseFretboardTune('')
    expect(parsed.notes).toEqual([])
    expect(parsed.barCount).toBe(0)
  })
})

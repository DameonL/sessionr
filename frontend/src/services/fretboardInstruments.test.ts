import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CUSTOM_TUNING,
  INSTRUMENT_PRESETS,
  clampComfortSpan,
  formatPositionLabel,
  formatShortPositionTag,
  formatTuningStrings,
  getDefaultComfortSpan,
  resolveInstrument,
  suggestOctaveShift,
} from './fretboardInstruments'

describe('fretboardInstruments', () => {
  it('includes all required traditional and fretted instruments', () => {
    const ids = INSTRUMENT_PRESETS.map((i) => i.id)
    expect(ids).toEqual([
      'fiddle',
      'mandolin',
      'octave-mandolin',
      'tenor-banjo',
      'bouzouki',
      'guitar',
    ])
  })

  it('computes instrument-aware comfort spans for 2, 3, and 4 fingers', () => {
    expect(getDefaultComfortSpan(2, 'one-per-fret')).toBe(1)
    expect(getDefaultComfortSpan(3, 'one-per-fret')).toBe(2)
    expect(getDefaultComfortSpan(4, 'one-per-fret')).toBe(3)

    expect(getDefaultComfortSpan(2, 'fifths-short')).toBe(3)
    expect(getDefaultComfortSpan(3, 'fifths-short')).toBe(5)
    expect(getDefaultComfortSpan(4, 'fifths-short')).toBe(6)
  })

  it('resolves preset instruments and falls back safely to defaults', () => {
    const fiddle = resolveInstrument('fiddle', 'aeae', DEFAULT_CUSTOM_TUNING)
    expect(fiddle.fretless).toBe(true)
    expect(fiddle.strings).toEqual([57, 64, 69, 76])

    const fallback = resolveInstrument('unknown', 'missing', DEFAULT_CUSTOM_TUNING)
    expect(fallback.id).toBe('fiddle')
    expect(fallback.basePositionFret).toBe(2)
    expect(fallback.strings).toEqual([55, 62, 69, 76])

    const banjo = resolveInstrument('tenor-banjo', 'gdae', DEFAULT_CUSTOM_TUNING)
    expect(banjo.basePositionFret).toBe(2)
    expect(formatPositionLabel(2, banjo.basePositionFret)).toBe('Pos 1')
    expect(formatPositionLabel(5, banjo.basePositionFret)).toBe('Pos 4')
    expect(formatPositionLabel(1, banjo.basePositionFret)).toBe('Half Pos')
    expect(formatShortPositionTag(2, banjo.basePositionFret)).toBe('P1')
    expect(formatShortPositionTag(1, banjo.basePositionFret)).toBe('½')

    expect(resolveInstrument('tenor-banjo', 'dgbe', DEFAULT_CUSTOM_TUNING).basePositionFret).toBe(1)
    expect(resolveInstrument('mandolin', 'gdae', DEFAULT_CUSTOM_TUNING).basePositionFret).toBe(2)
    expect(resolveInstrument('bouzouki', 'gdad', DEFAULT_CUSTOM_TUNING).basePositionFret).toBe(2)
    expect(resolveInstrument('octave-mandolin', 'gdae', DEFAULT_CUSTOM_TUNING).basePositionFret).toBe(2)
    expect(resolveInstrument('guitar', 'eadgbe', DEFAULT_CUSTOM_TUNING).basePositionFret).toBe(1)
    expect(resolveInstrument('guitar', 'dadgad', DEFAULT_CUSTOM_TUNING).basePositionFret).toBe(2)
  })

  it('resolves custom tunings with clamped MIDI values and string counts', () => {
    const custom = resolveInstrument('custom', 'custom', {
      strings: [10, 50, 57, 120],
      fretless: true,
      fretCount: 30,
      spanMode: 'fifths-short',
    })
    expect(custom.strings).toEqual([28, 50, 57, 88])
    expect(custom.fretCount).toBe(24)
    expect(custom.fretless).toBe(true)
    expect(formatTuningStrings([55, 62, 69, 76])).toBe('G3 · D4 · A4 · E5')
    expect(clampComfortSpan(99)).toBe(8)
    expect(clampComfortSpan(0)).toBe(1)
  })

  it('keeps treble-clef reels at written octave on Fiddle/Mandolin and shifts -1 octave on Guitar/Bouzouki/Irish Tenor Banjo', () => {
    // D major reel range D4..B5 (62..83)
    const reelNotes = [62, 64, 66, 67, 69, 71, 73, 74, 76, 78, 79, 81, 83]

    const fiddle = resolveInstrument('fiddle', 'gdae', DEFAULT_CUSTOM_TUNING)
    expect(suggestOctaveShift(reelNotes, fiddle.strings, fiddle.fretCount)).toBe(0)

    const tenorBanjo = resolveInstrument('tenor-banjo', 'gdae', DEFAULT_CUSTOM_TUNING)
    expect(suggestOctaveShift(reelNotes, tenorBanjo.strings, tenorBanjo.fretCount)).toBe(-1)

    const bouzouki = resolveInstrument('bouzouki', 'gdad', DEFAULT_CUSTOM_TUNING)
    expect(suggestOctaveShift(reelNotes, bouzouki.strings, bouzouki.fretCount)).toBe(-1)

    const guitar = resolveInstrument('guitar', 'dadgad', DEFAULT_CUSTOM_TUNING)
    expect(suggestOctaveShift(reelNotes, guitar.strings, guitar.fretCount)).toBe(-1)
  })
})

import type { ResolvedInstrument } from '../services/fretboardInstruments'
import type { MappedNote } from '../services/fretboardMapper'
import { spellMidiNote } from '../services/noteSpelling'
import { midiToNoteName } from '../services/pitchDetector'

export interface FretboardSvgProps {
  instrument: ResolvedInstrument
  comfortSpan: number
  prefersFlats: boolean
  activeNote: MappedNote | null
  /** Other notes in the current position segment, rendered as ghost dots to show coverage. */
  segmentNotes?: MappedNote[]
  onAuditionNote?: (midi: number) => void
}

const SINGLE_DOT_FRETS = new Set([3, 5, 7, 9, 15, 17, 19, 21])
const DOUBLE_DOT_FRETS = new Set([12])
const FIDDLE_GUIDE_FRETS = new Set([2, 4, 5, 7, 9, 10, 12])

/**
 * Interactive SVG fretboard / fingerboard.
 *
 * Strings are drawn top-to-bottom from highest pitch to lowest pitch (standard
 * tablature orientation). Highlights the active hand-position window, the current
 * note's string/fret/finger, reach warnings, and ghost dots for the surrounding phrase.
 */
export function FretboardSvg({
  instrument,
  comfortSpan,
  prefersFlats,
  activeNote,
  segmentNotes = [],
  onAuditionNote,
}: FretboardSvgProps) {
  const { strings, fretCount, fretless } = instrument
  const stringCount = strings.length

  const nutX = 56
  const fretWidth = 42
  const rightPad = 20
  const topPad = 36
  const bottomPad = 24
  const stringGap = stringCount >= 6 ? 24 : 28

  const boardWidth = nutX + fretCount * fretWidth + rightPad
  const firstStringY = topPad + 14
  const lastStringY = firstStringY + (stringCount - 1) * stringGap
  const boardTop = firstStringY - 14
  const boardBottom = lastStringY + 14
  const boardHeight = boardBottom + bottomPad

  const fretCenterX = (fret: number) => {
    if (fret === 0) return nutX - 18
    return nutX + (fret - 0.5) * fretWidth
  }

  const fretLineX = (fret: number) => nutX + fret * fretWidth

  // Display order: row 0 = highest string (strings.length - 1), row N-1 = lowest string (0)
  const stringY = (stringIndex: number) => {
    const rowFromTop = stringCount - 1 - stringIndex
    return firstStringY + rowFromTop * stringGap
  }

  const activePos = activeNote ? activeNote.handPosition : 1
  const winStartFret = Math.max(1, activePos)
  const winEndFret = Math.min(fretCount, activePos + comfortSpan)
  const winX = nutX + (winStartFret - 1) * fretWidth + 3
  const winW = Math.max(fretWidth - 6, (winEndFret - winStartFret + 1) * fretWidth - 6)
  const isShiftedPos = activePos > 1

  // Collect unique ghost positions in the current segment (excluding active note's exact spot)
  const ghostMap = new Map<string, { stringIndex: number; fret: number; isStretch: boolean }>()
  for (const n of segmentNotes) {
    if (n.unplayable || n.stringIndex < 0 || n.fret < 0) continue
    if (activeNote && n.stringIndex === activeNote.stringIndex && n.fret === activeNote.fret) continue
    const key = `${n.stringIndex}:${n.fret}`
    if (!ghostMap.has(key)) {
      ghostMap.set(key, { stringIndex: n.stringIndex, fret: n.fret, isStretch: n.isStretch })
    }
  }

  const activeFingerText = activeNote
    ? activeNote.fret === 0
      ? 'O'
      : `${activeNote.finger}${activeNote.isStretch ? '+' : ''}`
    : ''

  return (
    <div className="fretboard-svg-wrap" role="region" aria-label={`${instrument.label} fretboard`}>
      <svg
        viewBox={`0 0 ${boardWidth} ${boardHeight}`}
        width={boardWidth}
        height={boardHeight}
        className="fretboard-svg"
      >
        {/* Neck background */}
        <rect
          x={nutX}
          y={boardTop}
          width={fretCount * fretWidth}
          height={boardBottom - boardTop}
          rx={6}
          className={fretless ? 'fb-neck fb-neck-fretless' : 'fb-neck'}
        />

        {/* Active hand-position window */}
        <rect
          x={winX}
          y={boardTop - 4}
          width={winW}
          height={boardBottom - boardTop + 8}
          rx={6}
          className={isShiftedPos ? 'fb-hand-window fb-hand-shifted' : 'fb-hand-window'}
        />
        <text
          x={winX + winW / 2}
          y={14}
          textAnchor="middle"
          className={isShiftedPos ? 'fb-pos-label fb-pos-label-shifted' : 'fb-pos-label'}
        >
          {`Pos ${activePos} (${fretless ? 'semitones' : 'frets'} ${winStartFret}–${winEndFret})`}
        </text>

        {/* Nut */}
        <line
          x1={nutX}
          y1={boardTop}
          x2={nutX}
          y2={boardBottom}
          className="fb-nut"
        />

        {/* Fret wires (or subtle guide lines on fretless instruments) + fret numbers */}
        {Array.from({ length: fretCount }, (_, i) => i + 1).map((fret) => {
          const x = fretLineX(fret)
          const cx = fretCenterX(fret)
          const midY = (firstStringY + lastStringY) / 2
          const showGuide = !fretless || FIDDLE_GUIDE_FRETS.has(fret)
          return (
            <g key={fret}>
              {showGuide && (
                <line
                  x1={x}
                  y1={boardTop}
                  x2={x}
                  y2={boardBottom}
                  className={fretless ? 'fb-fret-guide' : 'fb-fret-wire'}
                />
              )}
              <text x={cx} y={boardBottom + 16} textAnchor="middle" className="fb-fret-num">
                {fret}
              </text>
              {SINGLE_DOT_FRETS.has(fret) && (
                <circle cx={cx} cy={midY} r={4} className="fb-inlay-dot" />
              )}
              {DOUBLE_DOT_FRETS.has(fret) && (
                <>
                  <circle cx={cx} cy={midY - stringGap * 0.65} r={4} className="fb-inlay-dot" />
                  <circle cx={cx} cy={midY + stringGap * 0.65} r={4} className="fb-inlay-dot" />
                </>
              )}
            </g>
          )
        })}

        {/* Strings + tuning labels */}
        {strings.map((openMidi, sIdx) => {
          const y = stringY(sIdx)
          // Slightly thicker stroke for lower strings
          const thickness = 1.2 + ((stringCount - 1 - sIdx) / Math.max(1, stringCount - 1)) * 0.2 + (sIdx === 0 ? 0.6 : 0)
          return (
            <g key={sIdx}>
              <text x={10} y={y + 4} className="fb-string-label">
                {midiToNoteName(openMidi)}
              </text>
              <line
                x1={nutX}
                y1={y}
                x2={nutX + fretCount * fretWidth}
                y2={y}
                strokeWidth={Math.min(2.6, thickness)}
                className="fb-string-line"
              />
            </g>
          )
        })}

        {/* Clickable audition hit targets across all string/fret intersections */}
        {onAuditionNote &&
          strings.map((openMidi, sIdx) => {
            const y = stringY(sIdx)
            return Array.from({ length: fretCount + 1 }, (_, fret) => {
              const midi = openMidi + fret
              return (
                <rect
                  key={`hit-${sIdx}-${fret}`}
                  x={fret === 0 ? nutX - 30 : nutX + (fret - 1) * fretWidth}
                  y={y - stringGap / 2}
                  width={fret === 0 ? 30 : fretWidth}
                  height={stringGap}
                  fill="transparent"
                  className="fb-hit-target"
                  onClick={() => onAuditionNote(midi)}
                >
                  <title>{`${midiToNoteName(midi)} (${spellMidiNote(midi, prefersFlats)}) — Fret ${fret}`}</title>
                </rect>
              )
            })
          })}

        {/* Segment ghost markers showing notes covered in the current position */}
        {Array.from(ghostMap.values()).map((g) => (
          <circle
            key={`ghost-${g.stringIndex}-${g.fret}`}
            cx={fretCenterX(g.fret)}
            cy={stringY(g.stringIndex)}
            r={8}
            className={g.isStretch ? 'fb-ghost-dot fb-ghost-stretch' : 'fb-ghost-dot'}
          />
        ))}

        {/* Active note marker */}
        {activeNote && !activeNote.unplayable && activeNote.stringIndex >= 0 && (
          <g
            transform={`translate(${fretCenterX(activeNote.fret)}, ${stringY(activeNote.stringIndex)})`}
            className="fb-active-group"
          >
            <circle
              r={12}
              className={
                activeNote.isStretch
                  ? 'fb-active-dot fb-active-stretch'
                  : activeNote.fret === 0
                    ? 'fb-active-dot fb-active-open'
                    : 'fb-active-dot'
              }
            />
            <text
              y={4}
              textAnchor="middle"
              className={activeNote.fret === 0 ? 'fb-active-text fb-active-text-open' : 'fb-active-text'}
            >
              {activeFingerText}
            </text>
          </g>
        )}
      </svg>
    </div>
  )
}

import { formatPositionLabel, type ResolvedInstrument } from '../services/fretboardInstruments'
import type { EvaluatedNote } from '../services/fretboardMapper'
import { spellMidiNote } from '../services/noteSpelling'
import { midiToNoteName } from '../services/pitchDetector'

export interface FretboardSvgProps {
  instrument: ResolvedInstrument
  handPosition: number
  comfortSpan: number
  prefersFlats: boolean
  activeNote: EvaluatedNote | null
  /** Other notes in the current bar, shown as context dots on the neck. */
  barNotes?: EvaluatedNote[]
  onAuditionNote?: (midi: number) => void
  onSelectHandPosition?: (fret: number) => void
}

const SINGLE_DOT_FRETS = new Set([3, 5, 7, 9, 15, 17, 19, 21])
const DOUBLE_DOT_FRETS = new Set([12])
const FIDDLE_GUIDE_FRETS = new Set([2, 4, 5, 7, 9, 10, 12])

/**
 * Interactive SVG fretboard / fingerboard.
 *
 * Shows the player's chosen hand-position window and lights up EVERY accessible
 * string/fret location for the selected note (plus optional bar context notes),
 * allowing the player to decide for themselves when to shift positions.
 */
export function FretboardSvg({
  instrument,
  handPosition,
  comfortSpan,
  prefersFlats,
  activeNote,
  barNotes = [],
  onAuditionNote,
  onSelectHandPosition,
}: FretboardSvgProps) {
  const { strings, fretCount, fretless, basePositionFret } = instrument
  const stringCount = strings.length

  const nutX = 56
  const fretWidth = 42
  const rightPad = 20
  const topPad = 38
  const bottomPad = 28
  const stringGap = stringCount >= 6 ? 26 : 30

  const boardWidth = nutX + fretCount * fretWidth + rightPad
  const firstStringY = topPad + 16
  const lastStringY = firstStringY + (stringCount - 1) * stringGap
  const boardTop = firstStringY - 16
  const boardBottom = lastStringY + 16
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

  const maxPos = Math.max(1, fretCount - comfortSpan)
  const clampedPos = Math.max(1, Math.min(maxPos, handPosition))
  const winStartFret = clampedPos
  const winEndFret = Math.min(fretCount, clampedPos + comfortSpan)
  const winX = nutX + (winStartFret - 1) * fretWidth + 3
  const winW = Math.max(fretWidth - 6, (winEndFret - winStartFret + 1) * fretWidth - 6)
  const isShiftedPos = clampedPos !== basePositionFret
  const posLabel = formatPositionLabel(clampedPos, basePositionFret)

  // Key set of active note spots so ghost dots don't draw underneath them
  const activeSpotKeys = new Set(
    (activeNote?.positions ?? []).map((p) => `${p.stringIndex}:${p.fret}`),
  )

  // Collect best spot for each distinct pitch in the current bar for ghost context
  const ghostMap = new Map<
    string,
    {
      stringIndex: number
      fret: number
      midi: number
      status: 'open' | 'in-position' | 'reach' | 'out-of-position'
    }
  >()

  for (const n of barNotes) {
    if (!n.bestPosition) continue
    const { stringIndex, fret, status } = n.bestPosition
    const key = `${stringIndex}:${fret}`
    if (activeSpotKeys.has(key) || ghostMap.has(key)) continue
    ghostMap.set(key, { stringIndex, fret, midi: n.midi, status })
  }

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

        {/* Subtle accidental-fret tint on Fret 1 when Position 1 starts on Fret 2 */}
        {basePositionFret === 2 && (
          <g>
            <rect
              x={nutX}
              y={boardTop}
              width={fretWidth}
              height={boardBottom - boardTop}
              className="fb-accidental-fret"
            />
            <text x={fretCenterX(1)} y={boardTop - 6} textAnchor="middle" className="fb-accidental-hint">
              accid.
            </text>
          </g>
        )}

        {/* Player's hand-position window */}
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
          y={15}
          textAnchor="middle"
          className={isShiftedPos ? 'fb-pos-label fb-pos-label-shifted' : 'fb-pos-label'}
        >
          {`${posLabel} (${fretless ? 'semitones' : 'frets'} ${winStartFret}–${winEndFret})`}
        </text>

        {/* Nut */}
        <line x1={nutX} y1={boardTop} x2={nutX} y2={boardBottom} className="fb-nut" />
        <text x={fretCenterX(0)} y={boardBottom + 18} textAnchor="middle" className="fb-fret-num">
          0
        </text>

        {/* Fret wires (or guide lines on fretless) + clickable fret numbers to move hand window */}
        {Array.from({ length: fretCount }, (_, i) => i + 1).map((fret) => {
          const x = fretLineX(fret)
          const cx = fretCenterX(fret)
          const midY = (firstStringY + lastStringY) / 2
          const showGuide = !fretless || FIDDLE_GUIDE_FRETS.has(fret)
          const inWindow = fret >= winStartFret && fret <= winEndFret
          const canMoveHere = Boolean(onSelectHandPosition) && fret <= maxPos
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
              {SINGLE_DOT_FRETS.has(fret) && (
                <circle cx={cx} cy={midY} r={4} className="fb-inlay-dot" />
              )}
              {DOUBLE_DOT_FRETS.has(fret) && (
                <>
                  <circle cx={cx} cy={midY - stringGap * 0.65} r={4} className="fb-inlay-dot" />
                  <circle cx={cx} cy={midY + stringGap * 0.65} r={4} className="fb-inlay-dot" />
                </>
              )}
              <text
                x={cx}
                y={boardBottom + 18}
                textAnchor="middle"
                className={`fb-fret-num ${inWindow ? 'fb-fret-num-active' : ''} ${canMoveHere ? 'fb-fret-num-clickable' : ''}`}
                onClick={canMoveHere ? () => onSelectHandPosition?.(fret) : undefined}
              >
                {fret}
                {canMoveHere && (
                  <title>{`Move hand window to start at fret ${fret}`}</title>
                )}
              </text>
            </g>
          )
        })}

        {/* Strings + tuning labels */}
        {strings.map((openMidi, sIdx) => {
          const y = stringY(sIdx)
          const thickness =
            1.2 +
            ((stringCount - 1 - sIdx) / Math.max(1, stringCount - 1)) * 0.2 +
            (sIdx === 0 ? 0.6 : 0)
          return (
            <g key={sIdx}>
              <text x={8} y={y + 4} className="fb-string-label">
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

        {/* Bar context ghost markers showing other notes in the current bar */}
        {Array.from(ghostMap.values()).map((g) => (
          <g
            key={`ghost-${g.stringIndex}-${g.fret}`}
            transform={`translate(${fretCenterX(g.fret)}, ${stringY(g.stringIndex)})`}
            className="fb-ghost-group"
          >
            <circle
              r={10}
              className={`fb-ghost-dot ${
                g.status === 'reach'
                  ? 'fb-ghost-stretch'
                  : g.status === 'out-of-position'
                    ? 'fb-ghost-outside'
                    : ''
              }`}
            />
            <text y={3.5} textAnchor="middle" className="fb-ghost-text">
              {spellMidiNote(g.midi, prefersFlats)}
            </text>
          </g>
        ))}

        {/* ALL accessible spots on the neck for the active selected note */}
        {(activeNote?.positions ?? []).map((pos) => {
          const cx = fretCenterX(pos.fret)
          const cy = stringY(pos.stringIndex)
          const isOpen = pos.status === 'open'
          const isInPos = pos.status === 'in-position'
          const isReach = pos.status === 'reach'
          const label = isOpen
            ? 'O'
            : isInPos
              ? String(pos.finger)
              : isReach
                ? `${pos.finger}+`
                : String(pos.fret)

          const circleClass = isOpen
            ? 'fb-active-dot fb-active-open'
            : isInPos
              ? 'fb-active-dot'
              : isReach
                ? 'fb-active-dot fb-active-stretch'
                : 'fb-active-dot fb-active-outside'

          const textClass = isOpen
            ? 'fb-active-text fb-active-text-open'
            : pos.status === 'out-of-position'
              ? 'fb-active-text fb-active-text-outside'
              : 'fb-active-text'

          return (
            <g
              key={`active-${pos.stringIndex}-${pos.fret}`}
              transform={`translate(${cx}, ${cy})`}
              className="fb-active-group"
            >
              <circle r={pos.status === 'out-of-position' ? 11 : 13} className={circleClass} />
              <text y={4} textAnchor="middle" className={textClass}>
                {label}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

import type { HandPositionEvaluation } from './fretboardMapper'

/**
 * Color-codes noteheads in the rendered abcjs SVG according to their
 * reachability from the player's currently selected hand position:
 * - Default ink: comfortable inside the hand window (or open string)
 * - `.fb-note-reach`: requires a 1–2 fret stretch from the hand window
 * - `.fb-note-outside`: outside the current hand window (playable elsewhere on neck)
 * - `.fb-note-unplayable`: outside the instrument's pitch range
 */
export function annotateSheetMusicReachability(
  svg: SVGSVGElement | null,
  noteEls: SVGElement[],
  evaluation: HandPositionEvaluation,
): void {
  if (!svg) return

  // Remove any legacy annotation overlay group if present.
  svg.querySelector('.fb-staff-annotations')?.remove()

  const count = Math.min(noteEls.length, evaluation.notes.length)
  for (let i = 0; i < noteEls.length; i++) {
    const el = noteEls[i]
    el.classList.remove('fb-note-reach', 'fb-note-outside', 'fb-note-unplayable')
    if (i >= count) continue

    const status = evaluation.notes[i].status
    if (status === 'reach') {
      el.classList.add('fb-note-reach')
    } else if (status === 'out-of-position') {
      el.classList.add('fb-note-outside')
    } else if (status === 'unplayable') {
      el.classList.add('fb-note-unplayable')
    }
  }
}

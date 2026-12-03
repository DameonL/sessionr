import { formatPositionLabel } from './fretboardInstruments'
import type { FretboardMapResult, MappedNote } from './fretboardMapper'
import { midiToNoteName } from './pitchDetector'

const SVG_NS = 'http://www.w3.org/2000/svg'

interface PlacedNote {
  note: MappedNote
  cx: number
  top: number
  bottom: number
  staffIndex: number
}

function createSvgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const el = document.createElementNS(SVG_NS, tag)
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v))
  }
  return el
}

/**
 * Draws fret/finger labels directly underneath every notehead on its staff line,
 * color-codes shifted/reach notes, and renders shift brackets + reach tags above
 * the staff so the player sees *where* to shift vs. reach right on the sheet music.
 */
export function annotateSheetMusicSvg(
  svg: SVGSVGElement | null,
  noteEls: SVGElement[],
  mapped: FretboardMapResult,
  strings: number[],
  basePositionFret: number,
  comfortSpan: number,
): void {
  if (!svg) return

  svg.querySelector('.fb-staff-annotations')?.remove()
  for (const el of noteEls) {
    el.classList.remove('fb-note-shifted', 'fb-note-reach')
  }

  if (mapped.notes.length === 0 || noteEls.length === 0) return

  const staffEls = Array.from(svg.querySelectorAll<SVGGElement>('.abcjs-staff'))
  if (staffEls.length === 0) return

  let staffBoxes: Array<{ y: number; bottom: number; midY: number }>
  try {
    staffBoxes = staffEls.map((el) => {
      const b = el.getBBox()
      return { y: b.y, bottom: b.y + b.height, midY: b.y + b.height / 2 }
    })
  } catch {
    return
  }

  const placed: PlacedNote[] = []
  const count = Math.min(noteEls.length, mapped.notes.length)

  for (let i = 0; i < count; i++) {
    const el = noteEls[i]
    const note = mapped.notes[i]

    if (note.isStretch) {
      el.classList.add('fb-note-reach')
    } else if (note.handPosition !== basePositionFret) {
      el.classList.add('fb-note-shifted')
    }

    let box: DOMRect
    try {
      box = (el as unknown as SVGGraphicsElement).getBBox()
    } catch {
      continue
    }
    if (box.width === 0 && box.height === 0) continue

    const noteMidY = box.y + box.height / 2
    let bestStaff = 0
    let bestDist = Infinity
    for (let s = 0; s < staffBoxes.length; s++) {
      const dist = Math.abs(noteMidY - staffBoxes[s].midY)
      if (dist < bestDist) {
        bestDist = dist
        bestStaff = s
      }
    }

    placed.push({
      note,
      cx: box.x + box.width / 2,
      top: box.y,
      bottom: box.y + box.height,
      staffIndex: bestStaff,
    })
  }

  if (placed.length === 0) return

  const layer = createSvgEl('g', { class: 'fb-staff-annotations' })
  const stringNames = strings.map((m) => midiToNoteName(m).replace(/\d+$/, ''))

  let minAnnotatedY = Infinity
  let maxAnnotatedY = -Infinity

  for (let sIdx = 0; sIdx < staffBoxes.length; sIdx++) {
    const lineNotes = placed.filter((p) => p.staffIndex === sIdx)
    if (lineNotes.length === 0) continue

    const staff = staffBoxes[sIdx]
    const minNoteTop = Math.min(...lineNotes.map((p) => p.top))
    const maxNoteBottom = Math.max(...lineNotes.map((p) => p.bottom))

    const fretY = Math.max(staff.bottom + 15, maxNoteBottom + 11)
    const fingerY = fretY + 11
    const calloutY = Math.min(staff.y - 10, minNoteTop - 7)

    minAnnotatedY = Math.min(minAnnotatedY, calloutY - 12)
    maxAnnotatedY = Math.max(maxAnnotatedY, fingerY + 6)

    // 1. Aligned string+fret and finger labels directly under every notehead
    for (const item of lineNotes) {
      const { note, cx } = item
      const isShifted = note.handPosition !== basePositionFret
      const roleClass = note.isStretch
        ? 'fb-staff-reach'
        : isShifted
          ? 'fb-staff-shifted'
          : 'fb-staff-pos1'

      const fretLabel = note.unplayable
        ? '×'
        : `${stringNames[note.stringIndex] ?? ''}${note.fret}`
      const fingerLabel = note.unplayable
        ? '!'
        : note.fret === 0
          ? 'O'
          : `${note.finger}${note.isStretch ? '+' : ''}`

      const fretText = createSvgEl('text', {
        x: cx,
        y: fretY,
        'text-anchor': 'middle',
        class: `fb-staff-fret ${roleClass}`,
      })
      fretText.textContent = fretLabel
      layer.appendChild(fretText)

      const fingerText = createSvgEl('text', {
        x: cx,
        y: fingerY,
        'text-anchor': 'middle',
        class: `fb-staff-finger ${roleClass}`,
      })
      fingerText.textContent = fingerLabel
      layer.appendChild(fingerText)
    }

    // 2. Shift brackets & Reach callouts above the staff line
    let idx = 0
    while (idx < lineNotes.length) {
      const current = lineNotes[idx]
      const isShifted = current.note.handPosition !== basePositionFret

      if (isShifted) {
        const pos = current.note.handPosition
        let end = idx
        while (end + 1 < lineNotes.length && lineNotes[end + 1].note.handPosition === pos) {
          end += 1
        }
        const x1 = lineNotes[idx].cx - 6
        const x2 = lineNotes[end].cx + 6
        const bracketY = calloutY + 3

        layer.appendChild(
          createSvgEl('path', {
            d: `M ${x1} ${bracketY + 4} L ${x1} ${bracketY} L ${x2} ${bracketY} L ${x2} ${bracketY + 4}`,
            class: 'fb-staff-bracket',
          }),
        )

        const posLabel = formatPositionLabel(pos, basePositionFret)
        const label = createSvgEl('text', {
          x: Math.max(x1, (x1 + x2) / 2),
          y: bracketY - 3,
          'text-anchor': 'middle',
          class: 'fb-staff-shift-label',
        })
        label.textContent = `↗ ${posLabel} (${pos}–${pos + comfortSpan})`
        layer.appendChild(label)

        idx = end + 1
        continue
      }

      if (current.note.isStretch) {
        const reachText = createSvgEl('text', {
          x: current.cx,
          y: calloutY,
          'text-anchor': 'middle',
          class: 'fb-staff-reach-label',
        })
        reachText.textContent = 'Reach'
        layer.appendChild(reachText)
      }
      idx += 1
    }
  }

  svg.appendChild(layer)

  // Ensure the SVG viewBox never clips top shift brackets or bottom finger labels
  const vb = svg.viewBox?.baseVal
  if (vb && vb.width > 0 && vb.height > 0) {
    const newY = Math.min(vb.y, minAnnotatedY)
    const oldBottom = vb.y + vb.height
    const newBottom = Math.max(oldBottom, maxAnnotatedY)
    if (newY < vb.y || newBottom > oldBottom) {
      svg.setAttribute('viewBox', `${vb.x} ${newY} ${vb.width} ${newBottom - newY}`)
    }
  }
}

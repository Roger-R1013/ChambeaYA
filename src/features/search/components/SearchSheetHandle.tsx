import { useRef, type PointerEvent } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'

const POSITIONS = ['collapsed', 'middle', 'expanded'] as const
export type SearchSheetPosition = (typeof POSITIONS)[number]

const DRAG_START_PX = 8
const SNAP_DISTANCE_PX = 34

interface SearchSheetHandleProps {
  bodyId: string
  position: SearchSheetPosition
  onPositionChange: (position: SearchSheetPosition) => void
  countLabel?: string
}

interface Drag {
  sheet: HTMLElement
  pointerId: number
  initialY: number
  initialHeight: number
  workspaceHeight: number
  startedAt: number
  moved: boolean
}

function step(position: SearchSheetPosition, delta: number): SearchSheetPosition {
  const index = Math.min(POSITIONS.length - 1, Math.max(0, POSITIONS.indexOf(position) + delta))
  return POSITIONS[index] ?? position
}

export function SearchSheetHandle({ bodyId, position, onPositionChange, countLabel }: SearchSheetHandleProps) {
  const drag = useRef<Drag | null>(null)
  const suppressClick = useRef(false)
  const isExpanded = position === 'expanded'
  const action = isExpanded ? 'Contraer' : 'Expandir'
  const Chevron = isExpanded ? ChevronDown : ChevronUp

  function startDrag(event: PointerEvent<HTMLButtonElement>) {
    const sheet = event.currentTarget.parentElement
    if (!sheet || !event.isPrimary || event.button !== 0) return
    suppressClick.current = false
    drag.current = {
      sheet, pointerId: event.pointerId, initialY: event.clientY, initialHeight: sheet.getBoundingClientRect().height,
      workspaceHeight: sheet.parentElement?.clientHeight ?? 0, startedAt: event.timeStamp, moved: false,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    const delta = current.initialY - event.clientY
    if (!current.moved && Math.abs(delta) < DRAG_START_PX) return

    current.moved = true
    current.sheet.setAttribute('data-sheet-dragging', '')
    current.sheet.style.setProperty('--search-sheet-drag-height', `${current.initialHeight + delta}px`)
  }

  function finishDrag(event: PointerEvent<HTMLButtonElement>, cancel = false) {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    drag.current = null
    suppressClick.current = current.moved

    current.sheet.removeAttribute('data-sheet-dragging')
    current.sheet.style.removeProperty('--search-sheet-drag-height')
    if (cancel || !current.moved) return

    const delta = current.initialY - event.clientY
    const distance = Math.abs(delta)
    const quickSwipe = distance >= 16 && event.timeStamp - current.startedAt < 240
    if (distance < SNAP_DISTANCE_PX && !quickSwipe) return

    const steps = distance >= Math.max(120, current.workspaceHeight * 0.44) ? 2 : 1
    onPositionChange(step(position, Math.sign(delta) * steps))
  }

  return (
    <button type="button" aria-expanded={position !== 'collapsed'} aria-controls={bodyId}
      aria-label={`${action} profesionales destacados${countLabel ? `. ${countLabel}` : ''}`}
      className="relative flex h-11 shrink-0 touch-none items-center justify-between gap-2 px-2.5 pt-2 text-left text-label font-semibold text-ink select-none focus-visible:outline-offset-[-3px] md:hidden"
      onPointerDown={startDrag} onPointerMove={moveDrag} onPointerUp={(event) => finishDrag(event)}
      onPointerCancel={(event) => finishDrag(event, true)} onLostPointerCapture={(event) => finishDrag(event, true)}
      onClick={(event) => {
        if (suppressClick.current && event.detail > 0) {
          suppressClick.current = false
          return
        }
        onPositionChange(isExpanded ? 'collapsed' : step(position, 1))
      }}
      onKeyDown={(event) => {
        if (event.key === 'ArrowUp' || event.key === 'ArrowDown' || event.key === 'Escape') {
          event.preventDefault()
          onPositionChange(event.key === 'Escape' ? 'collapsed' : step(position, event.key === 'ArrowUp' ? 1 : -1))
        }
      }}>
      <span aria-hidden className="absolute top-1 left-1/2 h-1 w-8 -translate-x-1/2 rounded-full bg-border-strong" />
      <span>Profesionales destacados</span>
      <span className="ml-auto flex items-center gap-1.5">
        {countLabel && <span className="text-right text-xs leading-tight font-medium text-ink-muted tabular-nums">{countLabel}</span>}
        <Chevron className="size-4 shrink-0 text-primary-700" aria-hidden />
      </span>
    </button>
  )
}

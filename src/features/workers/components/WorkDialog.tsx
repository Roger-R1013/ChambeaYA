import { useEffect, useId, useRef, type ReactNode } from 'react'

export function WorkDialog({ title, children, onDismiss, wide, busy }: {
  title: string
  children: ReactNode
  onDismiss: () => void
  wide?: boolean
  busy?: boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const modal = dialog.current
    modal?.showModal()
    return () => modal?.close()
  }, [])

  return (
    <dialog ref={dialog} aria-labelledby={titleId} onCancel={(event) => {
      event.preventDefault()
      if (!busy) onDismiss()
    }} className={`fixed inset-0 m-auto max-h-[min(94dvh,52rem)] w-[calc(100%-1.5rem)] overflow-y-auto rounded-lg border border-border bg-white p-4 text-ink shadow-lg backdrop:bg-navy/60 sm:p-6 ${wide ? 'max-w-3xl' : 'max-w-md'}`}>
      <div className="flex min-w-0 flex-col gap-4">
        <h2 id={titleId} className="text-heading text-ink">{title}</h2>
        {children}
      </div>
    </dialog>
  )
}

import { useEffect, useId, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import { Link } from 'react-router'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { buttonStyles } from '@/components/ui/button.styles'
import { LoadingState } from '@/components/ui/LoadingState'
import { cn } from '@/lib/cn'
import { useNotificationInbox, type NotificationInbox } from './notificationContext'
import { MarkAllNotifications, NotificationRow } from './NotificationList'
import { notificationCenterPath } from './notifications'

function BellIcon({ inbox }: { inbox: NotificationInbox }) {
  const unread = inbox.summary?.unread ?? 0
  return <><Bell size={22} aria-hidden />{unread > 0 && <span aria-hidden className="absolute -top-0.5 right-0 flex min-h-5 min-w-5 items-center justify-center rounded-full bg-cta px-1 text-micro font-bold text-navy tabular-nums">
    {unread > 99 ? '99+' : unread}
  </span>}</>
}

function BellPanel({ inbox, dark }: { inbox: NotificationInbox; dark: boolean }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const container = useRef<HTMLDivElement>(null)
  const control = useRef<HTMLButtonElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const path = notificationCenterPath(inbox.scope)
  const label = inbox.summary ? `Notificaciones, ${inbox.summary.unread} sin leer` : 'Notificaciones'
  const controlStyle = cn('relative inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded-full',
    dark ? 'text-white hover:bg-navy-muted' : 'border border-border text-ink hover:bg-primary-50')

  useEffect(() => {
    if (!open) return
    title.current?.focus()
    function onPointer(event: PointerEvent) {
      if (event.target instanceof Node && !container.current?.contains(event.target)) setOpen(false)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      control.current?.focus()
    }
    const mobile = window.matchMedia('(max-width: 767px)')
    function onSize() { if (mobile.matches) setOpen(false) }
    mobile.addEventListener('change', onSize)
    document.addEventListener('pointerdown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      mobile.removeEventListener('change', onSize)
      document.removeEventListener('pointerdown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return <div ref={container} className="relative shrink-0">
    <Link to={path} aria-label={label} className={cn(controlStyle, 'md:hidden')}><BellIcon inbox={inbox} /></Link>
    <button ref={control} type="button" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={label}
      className={cn(controlStyle, 'hidden md:inline-flex')} onClick={() => setOpen((value) => !value)}><BellIcon inbox={inbox} /></button>
    {open && <section id={id} aria-label="Notificaciones recientes" className="absolute right-0 top-full z-50 mt-2 hidden w-[min(25rem,calc(100vw-2rem))] overflow-hidden rounded-lg border border-border bg-white text-ink shadow-xl md:block">
      <div className="border-b border-border p-3"><h2 ref={title} tabIndex={-1} className="text-heading text-ink outline-none">Notificaciones recientes</h2></div>
      <div className="max-h-[min(60vh,26rem)] overflow-y-auto overscroll-contain">
        {inbox.loading && !inbox.summary && <div className="p-3"><LoadingState label="Cargando notificaciones…" /></div>}
        {!inbox.sync.online && <p className="p-3 text-caption text-ink-muted">Sin conexión. Mostramos las notificaciones ya cargadas.</p>}
        {inbox.error && <div className="space-y-2 p-3"><Alert>{inbox.error.message}</Alert><Button size="sm" variant="outline" onClick={inbox.sync.refresh}>Reintentar</Button></div>}
        {inbox.summary && inbox.summary.recent.length === 0 && <p className="p-4 text-label text-ink-muted">Aún no tienes notificaciones.</p>}
        {inbox.summary && <ul>{inbox.summary.recent.map((item) => <NotificationRow key={item.id} item={item} inbox={inbox} compact onOpen={() => setOpen(false)} />)}</ul>}
      </div>
      <div className="flex flex-wrap items-start justify-between gap-2 border-t border-border p-3">
        <MarkAllNotifications inbox={inbox} />
        <Link to={path} className={buttonStyles({ variant: 'ghost', size: 'sm', className: 'min-h-11' })} onClick={() => setOpen(false)}>Ver todas</Link>
      </div>
    </section>}
  </div>
}

export function NotificationBell({ dark = false }: { dark?: boolean }) {
  const inbox = useNotificationInbox()
  if (!inbox?.enabled) return null
  return <BellPanel key={inbox.scope} inbox={inbox} dark={dark} />
}

import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Select } from '@/components/ui/Select'
import { Textarea } from '@/components/ui/Textarea'
import { useAsyncData } from '@/hooks/useAsyncData'
import { interactionSafety, REPORT_REASONS, type ReportReason } from '@/services/interactionSafety.service'
import { IMAGE_MIME_TYPES } from '@/utils/files'

const REPORT_STATUS: Record<string, string> = { received: 'Recibido', reviewing: 'En revisión', needs_info: 'Requiere información', resolved: 'Resuelto', dismissed: 'Desestimado' }

interface ReportProps {
  userId: string; target: string; targetName: string; requestId?: string
}

export function InteractionReport(props: ReportProps) {
  const { hash } = useLocation()
  const linked = hash === '#interaction-report'
  return <ReportSection key={String(linked)} {...props} linked={linked} />
}

function ReportSection({ userId, target, targetName, requestId, linked }: ReportProps & { linked: boolean }) {
  const [open, setOpen] = useState(linked)
  const panel = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    if (!linked) return
    const frame = requestAnimationFrame(() => panel.current?.scrollIntoView({ block: 'start' }))
    return () => cancelAnimationFrame(frame)
  }, [linked])
  return <details ref={panel} id="interaction-report" open={open} className="scroll-mt-20 rounded-lg border border-border bg-white p-3" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-label font-semibold text-ink">Reportar o bloquear a {targetName}</summary>
    {open && <ReportControls userId={userId} target={target} requestId={requestId} />}
  </details>
}

function ReportControls({ userId, target, requestId }: { userId: string; target: string; requestId?: string }) {
  const [reason, setReason] = useState<ReportReason>('advance_payment')
  const [description, setDescription] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const reportId = useRef<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const loadBlock = useCallback((signal: AbortSignal) => interactionSafety.blocked(target, signal), [target])
  const block = useAsyncData(loadBlock, { refreshKey: revision })
  const loadReports = useCallback((signal: AbortSignal) => interactionSafety.myReports(target, requestId, signal), [target, requestId])
  const reports = useAsyncData(loadReports, { refreshKey: revision })

  async function run(operation: () => Promise<void>) {
    if (busy) return
    setBusy(true)
    setError('')
    setMessage('')
    try { await operation() } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar el cambio.')
    } finally { setBusy(false) }
  }

  return <div className="mt-3 flex flex-col gap-3">
    {error && <Alert>{error}</Alert>}
    {message && <Alert tone="success">{message}</Alert>}
    <form className="flex flex-col gap-2" onSubmit={(event) => {
      event.preventDefault()
      if (!confirm) { setConfirm(true); return }
      void run(async () => {
        reportId.current ??= crypto.randomUUID()
        await interactionSafety.report({ id: reportId.current, userId, target, requestId, reason, description, evidence: file })
        reportId.current = null
        setDescription(''); setFile(null); setConfirm(false)
        if (input.current) input.current.value = ''
        setMessage('Reporte recibido. El equipo revisará lo ocurrido.')
        setRevision((value) => value + 1)
      })
    }}>
      <label className="text-label font-semibold">Motivo del reporte<Select value={reason} onChange={(event) => { setReason(event.target.value as ReportReason); setConfirm(false) }}>
        {Object.entries(REPORT_REASONS).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
      </Select></label>
      <label className="text-label font-semibold">Descripción<Textarea rows={3} value={description} minLength={10} maxLength={1500}
        onChange={(event) => { setDescription(event.target.value); setConfirm(false) }} required /></label>
      <label className="text-label">Evidencia privada opcional (imagen, hasta 5 MB)
        <input ref={input} type="file" accept={IMAGE_MIME_TYPES.join(',')} className="block w-full text-caption" onChange={(event) => { setFile(event.target.files?.[0] ?? null); setConfirm(false) }} />
      </label>
      <Button type="submit" size="sm" className="self-start" disabled={description.trim().length < 10} isLoading={busy}>{confirm ? 'Confirmar reporte' : 'Revisar reporte'}</Button>
    </form>
    {reports.data && reports.data.length > 0 && <ul aria-label="Tus reportes" className="space-y-1 text-caption text-ink-muted">
      {reports.data.map((item) => <li key={item.id}>{REPORT_REASONS[item.reason]} · {REPORT_STATUS[item.status] ?? item.status}
        {item.message && <p className="whitespace-pre-wrap wrap-anywhere">{item.message}</p>}
      </li>)}
    </ul>}
    <p className="text-caption text-ink-muted">El bloqueo limita futuras interacciones. Las contrataciones ya aceptadas y el historial conservan su acceso.</p>
    {block.status === 'error' && <Alert>{block.error.message}</Alert>}
    {block.status === 'success' && <Button variant="outline" size="sm" className="self-start" disabled={busy} onClick={() => run(async () => {
      await interactionSafety.setBlock(target, !block.data, requestId)
      setRevision((value) => value + 1)
      setMessage(block.data ? 'Bloqueo retirado.' : 'Bloqueo guardado para futuras interacciones.')
    })}>{block.data ? 'Quitar bloqueo' : 'Bloquear futuras interacciones'}</Button>}
  </div>
}

import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Card } from '@/components/ui/Card'
import { LoadingState } from '@/components/ui/LoadingState'
import { ROUTES } from '@/config/routes'
import { AvailabilitySelector } from '@/features/profile/components/AvailabilitySelector'
import { useServiceZones } from '@/features/profile/hooks/useProfileData'
import { useAsyncData, type AsyncState } from '@/hooks/useAsyncData'
import { availabilityService, type WorkSettings } from '@/services/availability.service'
import type { ServiceZone } from '@/types/profile'
import type { WorkerAvailability } from '@/types/worker'
import { AVAILABILITY_META } from '../availability'
import { WorkDialog } from './WorkDialog'

const WorkZoneEditor = lazy(() => import('./WorkZoneEditor'))
const STATUS_MESSAGES: Record<WorkerAvailability, string> = {
  available: 'Estás listo para recibir nuevas solicitudes de trabajo.',
  busy: 'Actualmente no estás aceptando nuevos trabajos.',
  offline: 'No estás disponible para recibir nuevas solicitudes.',
}
type Dialog = 'setup' | 'edit' | 'clear'

export function WorkerAvailabilitySettings({ userId }: { userId: string }) {
  const [revision, setRevision] = useState(0)
  const state = useAsyncData(availabilityService.getSettings, { refreshKey: revision })
  const zones = useServiceZones()
  if (state.status === 'loading') return <Card><LoadingState label="Cargando disponibilidad y zona de trabajo…" /></Card>
  if (state.status === 'error') return <Card className="space-y-3">
    <h2 className="text-heading text-ink">Disponibilidad laboral</h2>
    <Alert>{state.error.message}</Alert>
    <Button variant="outline" onClick={() => setRevision((value) => value + 1)}>Reintentar</Button>
  </Card>
  return <WorkControls key={userId} initial={state.data} zones={zones} />
}

function WorkControls({ initial, zones }: { initial: WorkSettings; zones: AsyncState<ServiceZone[]> }) {
  const [settings, setSettings] = useState(initial)
  const [mode, setMode] = useState<Dialog | null>(null)
  const [updating, setUpdating] = useState<WorkerAvailability | 'zone' | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const locked = useRef(false)
  const blocked = settings.issue === 'restricted' || settings.issue === 'approval'
  const needsZone = !settings.location || settings.issue === 'location' || settings.issue === 'coverage'
  const effectiveStatus = blocked || (settings.availability === 'available' && settings.issue) ? 'offline' : settings.availability
  const currentZone = zones.data?.find((zone) => zone.id === settings.zoneId)?.name
  const submitError = mode ? error : ''
  const isWorking = updating !== null
  const { hash } = useLocation()
  useEffect(() => {
    if (hash !== '#worker-availability' && hash !== '#worker-work-zone') return
    const frame = window.requestAnimationFrame(() => document.getElementById(hash.slice(1))?.scrollIntoView({ block: 'start' }))
    return () => window.cancelAnimationFrame(frame)
  }, [hash])

  function openDialog(next: Dialog | null) {
    if (locked.current) return
    setError('')
    setNotice('')
    setMode(next)
  }

  async function update(
    operation: WorkerAvailability | 'zone', save: () => Promise<WorkSettings>, message?: string,
  ) {
    if (locked.current) return
    locked.current = true
    setUpdating(operation)
    setError('')
    setNotice('')
    try {
      const result = await save()
      setSettings(result)
      setMode(null)
      setNotice(message ?? `Disponibilidad actualizada. ${AVAILABILITY_META[result.availability].label}.`)
    } catch (cause) {
      const code = cause instanceof Error && 'code' in cause ? cause.code : undefined
      if (code === 'worker_work_zone_required' || code === 'professional_approval_required' || code === 'professional_profile_incomplete') {
        const fresh = await availabilityService.getSettings(new AbortController().signal).catch(() => null)
        if (fresh) setSettings(fresh)
      }
      if (!mode && code === 'worker_work_zone_required') {
        setMode('setup')
      } else {
        setError(cause instanceof Error ? cause.message : 'No se pudieron guardar los cambios.')
      }
    } finally {
      locked.current = false
      setUpdating(null)
    }
  }

  function changeAvailability(status: WorkerAvailability) {
    if (status === 'available' && needsZone) { openDialog('setup'); return }
    if (status === 'available' && settings.issue === 'profile') {
      setError('Revisa tus datos, foto de perfil aprobada, categorías y forma de cobro antes de ponerte disponible.')
      return
    }
    if (status === settings.availability) return
    void update(status, () => availabilityService.setAvailability(status))
  }

  return (
    <>
      <Card as="section" id="worker-availability" aria-labelledby="work-availability-title" className="scroll-mt-4 space-y-3">
        <h2 id="work-availability-title" className="text-heading text-ink">Disponibilidad laboral</h2>
        <AvailabilitySelector value={effectiveStatus} disabled={blocked || isWorking}
          updating={updating === 'zone' ? null : updating} onChange={changeAvailability} />
        <p className="text-body text-ink-muted" role="status">{blocked
          ? settings.issue === 'approval' ? 'Podrás cambiar tu disponibilidad cuando se apruebe tu registro profesional.' : 'Tu disponibilidad está restringida.'
          : STATUS_MESSAGES[effectiveStatus]}</p>
        {!blocked && needsZone && <p className="text-label text-ink-muted">Completa tu zona de trabajo para aparecer entre los profesionales cercanos.</p>}
        {settings.issue === 'profile' && <Link to={ROUTES.workerProfessional} className="inline-flex min-h-11 items-center text-label text-primary-800 underline">Revisar perfil profesional</Link>}
        {!mode && error && <Alert>{error}</Alert>}
        {notice && <p className="text-label font-semibold text-success-700" role="status">{notice}</p>}
      </Card>

      <Card as="section" id="worker-work-zone" aria-labelledby="work-zone-title" className="scroll-mt-4 space-y-3">
        <h2 id="work-zone-title" className="text-heading text-ink">Mi zona de trabajo</h2>
        {settings.location ? (
          <div className="space-y-1">
            <p className="text-body font-semibold text-ink">{currentZone ?? 'Punto profesional configurado'}</p>
            <p className="text-body text-ink-muted">Ubicación compartida · Cobertura por radio de {settings.radiusKm} km</p>
          </div>
        ) : <p className="text-body text-ink-muted">Aún no has configurado tu zona de trabajo.</p>}
        <p className="text-label text-ink-muted">En las búsquedas se usa un punto aproximado. Tu ubicación de seguridad del registro sigue siendo privada.</p>
        <div className="flex flex-wrap gap-2">
          {!blocked && <Button variant="outline" disabled={isWorking} onClick={() => openDialog('edit')}>
            {settings.location ? 'Editar zona de trabajo' : 'Configurar zona de trabajo'}
          </Button>}
          {settings.location && <Button variant="ghost" disabled={isWorking} onClick={() => openDialog('clear')}>Dejar de compartir</Button>}
        </div>
      </Card>

      {mode === 'setup' && <WorkDialog title="Configura tu zona de trabajo" onDismiss={() => openDialog(null)}>
        <p className="text-body text-ink-muted">Para que los clientes puedan encontrarte, necesitamos saber desde dónde ofreces tus servicios y hasta dónde estás dispuesto a desplazarte.</p>
        <div className="flex flex-wrap gap-2">
          <Button className="whitespace-normal" onClick={() => openDialog('edit')}>Configurar mi zona de trabajo</Button>
          <Button variant="outline" onClick={() => openDialog(null)}>Más tarde</Button>
        </div>
      </WorkDialog>}
      {mode === 'edit' && <WorkDialog title="Configura tu zona de trabajo" wide busy={isWorking} onDismiss={() => openDialog(null)}>
        <Suspense fallback={<LoadingState label="Cargando mapa de cobertura…" />}>
          <WorkZoneEditor settings={settings} zones={zones} saving={isWorking} error={submitError} onCancel={() => openDialog(null)}
            onSave={(selection, radius, zoneId) => {
              void update('zone', () => availabilityService.saveLocation(selection.point, selection.source, radius, zoneId),
                'Tu zona de trabajo se actualizó correctamente.')
            }} />
        </Suspense>
      </WorkDialog>}
      {mode === 'clear' && <WorkDialog title="Dejar de compartir ubicación" busy={isWorking} onDismiss={() => openDialog(null)}>
        <p className="text-body text-ink-muted">Tu punto dejará de aparecer en las búsquedas. Si estás disponible, pasarás a Desconectado.</p>
        {submitError && <Alert>{submitError}</Alert>}
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" isLoading={isWorking} loadingText="Retirando ubicación…"
            onClick={() => update('zone', availabilityService.clearLocation, 'Dejaste de compartir tu ubicación profesional.')}>Dejar de compartir</Button>
          <Button variant="outline" disabled={isWorking} onClick={() => openDialog(null)}>Cancelar</Button>
        </div>
      </WorkDialog>}
    </>
  )
}

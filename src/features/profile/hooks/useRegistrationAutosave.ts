import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { professionalSecurity } from '@/services/professionalSecurity.service'
import { profileService } from '@/services/profile.service'
import {
  EMPTY_IDENTITY, getRegistrationChanges, normalizePersonal, normalizeProfessional, sameCategories, validateIdentity, type RegistrationDraft,
} from '../registrationDraft'

type SaveSection = 'personal' | 'professional' | 'identity'
type SaveErrors = Partial<Record<SaveSection, string>>

/** Mantiene el borrador en memoria y avanza la referencia guardada solo tras cada confirmación. */
export function useRegistrationAutosave(
  userId: string,
  initial: RegistrationDraft,
  { onPersonalSaved, onIdentitySaved }: { onPersonalSaved: () => Promise<void>; onIdentitySaved: () => void },
) {
  const [draft, setDraft] = useState(initial)
  const [confirmed, setConfirmed] = useState(initial)
  const [identityEditing, setIdentityEditing] = useState(false)
  const [saving, setSaving] = useState(false)
  const [hasSaved, setHasSaved] = useState(false)
  const [failure, setFailure] = useState<{ draft: RegistrationDraft; errors: SaveErrors } | null>(null)
  const currentDraft = useRef(initial)
  const currentConfirmed = useRef(initial)
  const currentFailure = useRef<typeof failure>(null)
  const inFlight = useRef<Promise<boolean> | null>(null)
  const mounted = useRef(true)
  const changes = getRegistrationChanges(draft, confirmed)
  const dirty = changes.hasPersonalChanges || changes.hasProfessionalChanges || changes.identityChanged

  function update<K extends keyof RegistrationDraft>(group: K, value: RegistrationDraft[K]) {
    if (currentDraft.current[group] === value) return
    currentDraft.current = { ...currentDraft.current, [group]: value }
    setDraft(currentDraft.current)
  }

  function confirm(patch: Partial<RegistrationDraft>) {
    currentConfirmed.current = { ...currentConfirmed.current, ...patch }
    setConfirmed(currentConfirmed.current)
    setHasSaved(true)
  }

  async function saveCurrent(includeIdentity: boolean) {
    const snapshot = currentDraft.current
    const changes = getRegistrationChanges(snapshot, currentConfirmed.current)
    const errors: SaveErrors = {}
    const needsPersonal = Object.keys(changes.personalPatch).length > 0
    const needsProfessional = Object.values(changes.professionalPatch).some((value) => value !== undefined)
    const identity = includeIdentity ? changes.identity : null
    if (!needsPersonal && !needsProfessional && !changes.categories && !identity) return true
    setSaving(true)

    async function save(section: SaveSection, action: () => Promise<void>) {
      if (!mounted.current) return
      try {
        await action()
      } catch (error) {
        errors[section] ??= error instanceof Error ? error.message : 'No se pudieron guardar los cambios.'
      }
    }

    if (needsPersonal) await save('personal', async () => {
      await profileService.updatePersonalInfo(userId, changes.personalPatch)
      confirm({ personal: { ...currentConfirmed.current.personal, ...changes.personalPatch } })
      await onPersonalSaved()
    })
    if (needsProfessional) await save('professional', async () => {
      await profileService.updateProfessionalDraft(userId, changes.professionalPatch)
      confirm({ professional: changes.confirmedProfessional })
    })
    const categories = changes.categories
    if (categories) await save('professional', async () => {
      await profileService.setWorkerCategories(categories)
      confirm({ categories })
    })
    if (identity) await save('identity', async () => {
      await professionalSecurity.document(identity)
      if (validateIdentity(currentDraft.current.identity).value === identity) update('identity', EMPTY_IDENTITY)
      setHasSaved(true)
      onIdentitySaved()
    })

    const failed = Object.keys(errors).length > 0
    currentFailure.current = failed ? { draft: snapshot, errors } : null
    setFailure(currentFailure.current)
    setSaving(false)
    return !failed
  }

  async function flush({ retry = false, includeIdentity = true } = {}): Promise<boolean> {
    if (!mounted.current) return false
    // Un envío puede esperar a un guardado iniciado por el temporizador.
    if (inFlight.current) {
      const succeeded = await inFlight.current
      return succeeded && flush({ includeIdentity })
    }
    if (!retry && currentFailure.current?.draft === currentDraft.current) return false
    const request = saveCurrent(includeIdentity)
    inFlight.current = request
    try {
      return await request
    } finally {
      if (inFlight.current === request) inFlight.current = null
    }
  }

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  const scheduledSave = useEffectEvent(() => { void flush({ includeIdentity: !identityEditing }) })
  useEffect(() => {
    if (!dirty || saving || failure?.draft === draft) return
    const timer = window.setTimeout(() => scheduledSave(), 750)
    return () => window.clearTimeout(timer)
  }, [draft, dirty, failure, identityEditing, saving])

  function reconcile(server: RegistrationDraft) {
    const local = currentDraft.current
    const baseline = currentConfirmed.current
    function merge<T extends object>(values: T, saved: T, fresh: T, normalize: (value: T) => T) {
      const comparable = normalize(values)
      const previous = normalize(saved)
      const result = { ...fresh }
      for (const key in values) {
        if (comparable[key] !== previous[key]) result[key] = values[key]
      }
      return result
    }
    const next = {
      personal: merge(local.personal, baseline.personal, server.personal, normalizePersonal),
      professional: merge(local.professional, baseline.professional, server.professional, normalizeProfessional),
      categories: sameCategories(local.categories, baseline.categories) ? server.categories : local.categories,
      identity: local.identity,
    }
    currentConfirmed.current = server
    currentDraft.current = next
    setConfirmed(server)
    setDraft(next)
    return next
  }

  return {
    draft, confirmed, dirty, saving, hasSaved, errors: dirty ? failure?.errors : undefined,
    update, setIdentityEditing, flush, reconcile, getConfirmed: () => currentConfirmed.current,
  }
}

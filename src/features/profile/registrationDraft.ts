import type { ProfessionalSecurityStatus } from '@/services/professionalSecurity.service'
import type { IdentityDocument, WorkerProfile } from '@/types/profile'
import type { User } from '@/types/user'
import {
  parseRate, requiresRate, toPersonalInfoValues, toWorkerProfessionalValues,
  validateCategorySelection, validatePersonalInfo, validateWorkerProfessional,
} from './validation'

export const REGISTRATION_SECTIONS = {
  personal: { id: 'informacion-personal', title: 'Información personal' },
  professional: { id: 'experiencia-profesional', title: 'Tu experiencia laboral' },
  certificates: { id: 'certificados', title: 'Certificados y recomendaciones laborales' },
  location: { id: 'ubicacion', title: 'Verifica tu ubicación' },
  identity: { id: 'identidad', title: 'Verifica tu identidad' },
  face: { id: 'captura-facial', title: 'Verificación facial' },
  review: { id: 'revision-envio', title: 'Finaliza tu registro' },
} as const

export const EMPTY_IDENTITY = { number: '', complement: '' }
export const LOCATION_MAX_AGE = 24 * 60 * 60 * 1000
export const LOCATION_MAX_ACCURACY = 250

export function canEditRegistration(status: ProfessionalSecurityStatus) {
  return !status.suspended && ['unverified', 'rejected', 'corrections'].includes(status.status)
}

export function createRegistrationDraft(user: User, profile: WorkerProfile) {
  return {
    personal: toPersonalInfoValues(user),
    professional: toWorkerProfessionalValues(profile),
    categories: profile.categoryIds,
    identity: EMPTY_IDENTITY,
  }
}

export type RegistrationDraft = ReturnType<typeof createRegistrationDraft>

function changedFields<T extends object, K extends keyof T>(
  current: T, previous: T, fields: readonly K[], errors: Partial<Record<K, string>>,
) {
  const patch: Partial<T> = {}
  for (const key of fields) {
    if (!errors[key] && current[key] !== previous[key]) patch[key] = current[key]
  }
  return patch
}

export function normalizePersonal(values: RegistrationDraft['personal']) {
  return {
    firstName: values.firstName.trim(),
    lastName: values.lastName.trim(),
    phone: values.phone.replace(/[\s-]/g, ''),
  }
}

export function normalizeProfessional(values: RegistrationDraft['professional']) {
  const experience = values.experienceYears.trim()
  return {
    ...values,
    profession: values.profession.trim(),
    description: values.description.trim(),
    experienceYears: /^\d+$/.test(experience) ? String(Number(experience)) : experience,
    baseRateBob: requiresRate(values.pricingMode)
      ? String(parseRate(values.baseRateBob) ?? values.baseRateBob.trim())
      : '',
  }
}

export function sameCategories(a: string[], b: string[]) {
  return a.length === b.length && a.every((id) => b.includes(id))
}

export function validateIdentity({ number, complement }: RegistrationDraft['identity']) {
  const cleanNumber = number.trim().replace(/[ .-]+/g, '')
  const cleanComplement = complement.trim().replace(/[ .-]+/g, '').toUpperCase()
  const numberError = /^[0-9]{4,14}$/.test(cleanNumber) ? undefined : 'Ingresa de 4 a 14 dígitos.'
  const complementError = /^[A-Z0-9]{0,4}$/.test(cleanComplement) ? undefined : 'Ingresa hasta 4 letras o números.'
  return { numberError, complementError, value: numberError || complementError ? null : cleanNumber + cleanComplement }
}

export function getRegistrationChanges(draft: RegistrationDraft, confirmed: RegistrationDraft) {
  const personal = normalizePersonal(draft.personal)
  const previousPersonal = normalizePersonal(confirmed.personal)
  const professional = normalizeProfessional(draft.professional)
  const previousProfessional = normalizeProfessional(confirmed.professional)
  const personalFields = ['firstName', 'lastName', 'phone'] as const
  const professionalFields = ['profession', 'description', 'experienceYears', 'pricingMode', 'baseRateBob'] as const
  const personalErrors = validatePersonalInfo(draft.personal)
  const professionalErrors = validateWorkerProfessional(draft.professional, false)
  const categoryChanged = !sameCategories(draft.categories, confirmed.categories)
  const hasPersonalChanges = personalFields.some((key) => personal[key] !== previousPersonal[key])
  const hasProfessionalChanges = professionalFields.some((key) => professional[key] !== previousProfessional[key])
  const identityChanged = Boolean(draft.identity.number.trim() || draft.identity.complement.trim())
  const professionalPatch = changedFields(professional, previousProfessional, professionalFields, professionalErrors)
  const pricingChanged = Boolean(professionalPatch.pricingMode || professionalPatch.baseRateBob)
  // La tarifa y la modalidad se escriben juntas para respetar el CHECK de precios.
  const pricingReady = pricingChanged && !professionalErrors.pricingMode && !professionalErrors.baseRateBob
  return {
    hasPersonalChanges,
    hasProfessionalChanges: hasProfessionalChanges || categoryChanged,
    identityChanged,
    personalPatch: changedFields(personal, previousPersonal, personalFields, personalErrors),
    professionalPatch: {
      profession: professionalPatch.profession,
      description: professionalPatch.description,
      experienceYears: professionalPatch.experienceYears === undefined ? undefined : Number(professionalPatch.experienceYears),
      ...(pricingReady && professional.pricingMode ? {
        pricingMode: professional.pricingMode,
        baseRateBob: parseRate(professional.baseRateBob),
      } : {}),
    },
    confirmedProfessional: {
      ...previousProfessional,
      ...(professionalPatch.profession === undefined ? {} : { profession: professionalPatch.profession }),
      ...(professionalPatch.description === undefined ? {} : { description: professionalPatch.description }),
      ...(professionalPatch.experienceYears === undefined ? {} : { experienceYears: professionalPatch.experienceYears }),
      ...(pricingReady ? { pricingMode: professional.pricingMode, baseRateBob: professional.baseRateBob } : {}),
    },
    categories: categoryChanged && !validateCategorySelection(draft.categories) ? draft.categories : null,
    identity: identityChanged ? validateIdentity(draft.identity).value : null,
  }
}

export function isCurrentLocation(status: ProfessionalSecurityStatus, now: number) {
  const location = status.location
  return status.location_exception || Boolean(location && location.accuracy_m <= LOCATION_MAX_ACCURACY
    && now - Date.parse(location.received_at) < LOCATION_MAX_AGE)
}

export interface RegistrationRequirement {
  section: keyof typeof REGISTRATION_SECTIONS
  label: string
  complete: boolean
}

export function getRegistrationRequirements({
  draft, confirmed, status, documents, hasPhoto, activeCategories, now,
}: {
  draft: RegistrationDraft
  confirmed: RegistrationDraft
  status: ProfessionalSecurityStatus
  documents: IdentityDocument[]
  hasPhoto: boolean
  activeCategories: ReadonlySet<string>
  now: number
}): RegistrationRequirement[] {
  const changes = getRegistrationChanges(draft, confirmed)
  const personalComplete = !changes.hasPersonalChanges && !Object.keys(validatePersonalInfo(draft.personal)).length
  const professionalComplete = !changes.hasProfessionalChanges && !Object.keys(validateWorkerProfessional(draft.professional, false)).length
    && !validateCategorySelection(draft.categories) && draft.categories.some((id) => activeCategories.has(id))
  const identityComplete = status.document_registered && !changes.identityChanged &&
    (['id_front', 'id_back'] as const).every((kind) => documents.some((item) => item.kind === kind))
  const requirements: RegistrationRequirement[] = [
    { section: 'personal', label: 'Datos personales', complete: personalComplete },
    { section: 'personal', label: 'Foto de perfil', complete: hasPhoto },
    { section: 'professional', label: 'Experiencia, categorías y forma de cobro', complete: professionalComplete },
    { section: 'location', label: 'Ubicación de seguridad vigente', complete: isCurrentLocation(status, now) },
    { section: 'identity', label: 'Número y fotos del carnet', complete: identityComplete },
    { section: 'face', label: 'Captura facial y aviso de privacidad', complete: status.face_exception || (status.face_recorded && status.face_notice_accepted) },
  ]
  if (status.phone_required) requirements.push({ section: 'personal', label: 'Confirmación del celular', complete: status.phone_verified })
  return requirements
}

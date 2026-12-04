import type { Category } from './category'
import type { WorkerAvailability } from './worker'

/** Refleja `public.verification_status`. Solo el proceso de revisión puede cambiarlo. */
export type VerificationStatus = 'unverified' | 'pending' | 'in_review' | 'corrections' | 'verified' | 'rejected'

/** Refleja `public.pricing_mode` (migración 0004). */
export type PricingMode = 'per_hour' | 'per_job' | 'quote'

/** Tipo compartido de la categoría tal como se almacena en `public.categories`. */
export type CatalogCategory = Category

/** Zona de trabajo de `public.service_zones`. El trabajador elige una zona, sin indicar una dirección exacta. */
export interface ServiceZone {
  id: string
  name: string
}

/** Perfil profesional propio del trabajador con sesión iniciada (`public.worker_profiles`). */
export interface WorkerProfile {
  id: string
  profession: string | null
  description: string | null
  experienceYears: number | null
  serviceRadiusKm: number
  availability: WorkerAvailability
  verificationStatus: VerificationStatus
  /** Nota de la revisión, por ejemplo, el motivo de rechazo. Solo la escribe el equipo de revisión (migración 0006). */
  verificationNote: string | null
  serviceZoneId: string | null
  pricingMode: PricingMode | null
  /** Tarifa de referencia ("desde") en bolivianos. Solo para per_hour o per_job. */
  baseRateBob: number | null
  categoryIds: string[]
}

export interface PersonalInfoInput {
  firstName: string
  lastName: string
  phone: string
}

/** Columnas que la base de datos permite editar al trabajador. */
export interface WorkerProfileInput {
  profession: string
  description: string
  experienceYears: number
  serviceRadiusKm: number
  availability: WorkerAvailability
  serviceZoneId: string | null
  pricingMode: PricingMode
  baseRateBob: number | null
}

/** Refleja `public.professional_document_kind` (migración 0008). */
export type ProfessionalDocumentKind =
  | 'technical_certificate'
  | 'training_certificate'
  | 'employment_statement'
  | 'employer_recommendation'
  | 'company_employment_certificate'

/** Fila de `public.worker_certificates`. El archivo se guarda en un bucket privado. */
export interface WorkerCertificate {
  id: string
  documentKind: ProfessionalDocumentKind | null
  title: string
  issuer: string | null
  issuedOn: string | null
  storagePath: string
  reviewStatus: VerificationStatus
  createdAt: string
}

export interface CertificateInput {
  documentKind: ProfessionalDocumentKind
  title: string
  issuer: string
  /** Fecha ISO (YYYY-MM-DD) o valor vacío. */
  issuedOn: string
  file: File
}

/** Refleja `public.identity_document_kind`. */
export type IdentityDocumentKind = 'id_front' | 'id_back' | 'selfie'

export interface IdentityDocument {
  kind: IdentityDocumentKind
  storagePath: string
  createdAt: string
}

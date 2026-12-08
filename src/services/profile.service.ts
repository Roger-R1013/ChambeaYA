import { toDataError } from '@/features/auth/utils/authErrors'
import { securityError, securityRpc } from '@/services/professionalSecurity.service'
import { requireSupabase } from '@/lib/supabase'
import { categoriesService } from '@/services/categories.service'
import type {
  CatalogCategory,
  PersonalInfoInput,
  PricingMode,
  ServiceZone,
  VerificationStatus,
  WorkerProfile,
  WorkerProfileInput,
} from '@/types/profile'
import type { WorkerAvailability } from '@/types/worker'
import { IMAGE_MIME_TYPES, buildStoragePath, prepareImage, validateUploadFile } from '@/utils/files'

/* --------------------------------------------------------------------------
   Datos del perfil (fase 3). Cada consulta usa el JWT del usuario y las políticas
   RLS limitan el acceso a sus propias filas. Solo se escriben las columnas
   autorizadas al rol `authenticated` (migraciones 0002 y 0004):
     profiles        -> first_name, last_name, phone, avatar_url (solo archivo propio)
     worker_profiles -> profession, description, experience_years,
                        service_radius_km, availability_status,
                        service_zone_id, pricing_mode, base_rate_bob
   El cliente nunca envía verification_status ni account_type.
   -------------------------------------------------------------------------- */

interface WorkerProfileRow {
  id: string
  profession: string | null
  description: string | null
  experience_years: number | null
  service_radius_km: number
  availability_status: WorkerAvailability
  verification_status: VerificationStatus
  service_zone_id: string | null
  pricing_mode: PricingMode | null
  /** numeric se devuelve como número o cadena según la precisión. */
  base_rate_bob: number | string | null
}

const WORKER_COLUMNS =
  'id, profession, description, experience_years, service_radius_km, availability_status, verification_status, service_zone_id, pricing_mode, base_rate_bob'

/** Máximo de categorías por trabajador. La base de datos impone el límite con un disparador y una RPC. La interfaz aplica el mismo límite. */
export const MAX_WORKER_CATEGORIES = 5

const AVATAR_BUCKET = 'avatars'
const WORKER_PHOTO_BUCKET = 'worker-photo-review'

function normalizePhone(phone: string): string | null {
  const value = phone.replace(/[\s-]/g, '')
  return value === '' ? null : value
}

/** Ruta del objeto en el bucket avatars, válida solo si la URL apunta a la carpeta del usuario actual. */
function ownAvatarPath(url: string | undefined, userId: string): string | null {
  if (!url) return null
  const encoded = /\/storage\/v1\/object\/public\/avatars\/([^?#]+)$/.exec(url)?.[1]
  const path = encoded ? decodeURIComponent(encoded) : null
  return path && path.startsWith(`${userId}/`) ? path : null
}

export const profileService = {
  async updatePersonalInfo(userId: string, { firstName, lastName, phone }: Partial<PersonalInfoInput>): Promise<void> {
    const client = requireSupabase()
    const { data, error } = await client
      .from('profiles')
      .update({ first_name: firstName?.trim(), last_name: lastName?.trim(), phone: phone === undefined ? undefined : normalizePhone(phone) })
      .eq('id', userId)
      .select('id')
    if (error) throw securityError(error, 'No se pudieron guardar tus datos. Inténtalo de nuevo.')
    // RLS oculta las filas de otros usuarios sin devolver un error. Cero filas indica que no se guardaron cambios.
    if (!data || data.length !== 1) throw toDataError({ message: 'profile_not_found' })
  },

  async getWorkerProfile(userId: string): Promise<WorkerProfile> {
    const client = requireSupabase()
    const [profileResult, categoriesResult] = await Promise.all([
      client.from('worker_profiles').select(WORKER_COLUMNS).eq('id', userId).maybeSingle<WorkerProfileRow>(),
      client.from('worker_categories').select('category_id').eq('worker_id', userId),
    ])
    if (profileResult.error) throw toDataError(profileResult.error, 'No se pudo cargar tu perfil profesional.')
    if (!profileResult.data) throw toDataError({ message: 'worker_profile_not_found' })
    if (categoriesResult.error) throw toDataError(categoriesResult.error, 'No se pudieron cargar tus categorías.')

    const row = profileResult.data
    return {
      id: row.id,
      profession: row.profession,
      description: row.description,
      experienceYears: row.experience_years,
      serviceRadiusKm: row.service_radius_km,
      availability: row.availability_status,
      verificationStatus: row.verification_status,
      serviceZoneId: row.service_zone_id,
      pricingMode: row.pricing_mode,
      baseRateBob: row.base_rate_bob === null ? null : Number(row.base_rate_bob),
      categoryIds: (categoriesResult.data ?? []).map((item) => item.category_id as string).sort(),
    }
  },

  async updateWorkerProfile(userId: string, input: Pick<WorkerProfileInput,
    'profession' | 'description' | 'experienceYears' | 'pricingMode' | 'baseRateBob'>): Promise<void> {
    const client = requireSupabase()
    const { data, error } = await client
      .from('worker_profiles')
      .update({
        profession: input.profession.trim(),
        description: input.description.trim(),
        experience_years: input.experienceYears,
        pricing_mode: input.pricingMode,
        // La restricción CHECK de la base de datos rechaza una tarifa cuando el modo es 'quote'.
        base_rate_bob: input.pricingMode === 'quote' ? null : input.baseRateBob,
      })
      .eq('id', userId)
      .select('id')
    if (error) throw toDataError(error, 'No se pudo guardar tu perfil profesional. Inténtalo de nuevo.')
    if (!data || data.length !== 1) throw toDataError({ message: 'worker_profile_not_found' })
  },

  async updateProfessionalDraft(userId: string, input: Partial<Pick<WorkerProfileInput,
    'profession' | 'description' | 'experienceYears' | 'pricingMode' | 'baseRateBob'>>): Promise<void> {
    const { data, error } = await requireSupabase().from('worker_profiles')
      .update({
        profession: input.profession,
        description: input.description,
        experience_years: input.experienceYears,
        pricing_mode: input.pricingMode,
        base_rate_bob: input.baseRateBob,
      })
      .eq('id', userId)
      .in('verification_status', ['unverified', 'rejected', 'corrections'])
      .select('id')
    if (error) throw securityError(error, 'No se pudo guardar tu experiencia laboral.')
    if (data?.length !== 1) throw securityError({ message: 'verification_not_editable' }, 'No se pudo guardar tu experiencia laboral.')
  },

  /** Reemplaza de forma atómica las categorías del usuario actual (RPC `set_worker_categories`, SECURITY INVOKER). */
  async setWorkerCategories(categoryIds: string[]): Promise<string[]> {
    const client = requireSupabase()
    const { data, error } = await client.rpc('set_worker_categories', { p_category_ids: categoryIds })
    if (error) throw toDataError(error, 'No se pudieron guardar tus categorías. Inténtalo de nuevo.')
    return ((data as string[] | null) ?? []).slice().sort()
  },

  /** Catálogo compartido por toda la aplicación, obtenido con una única consulta en categoriesService. */
  listActiveCategories(): Promise<CatalogCategory[]> {
    return categoriesService.getAll()
  },

  async listServiceZones(): Promise<ServiceZone[]> {
    const client = requireSupabase()
    const { data, error } = await client
      .from('service_zones')
      .select('id, name')
      .eq('is_active', true)
      .order('sort_order', { ascending: true })
    if (error) throw toDataError(error, 'No se pudieron cargar las zonas de trabajo.')
    return (data ?? []) as ServiceZone[]
  },

  getPendingWorkerPhoto(signal: AbortSignal) {
    return securityRpc<{ pending: boolean; correction: string | null; message: string | null } | null>('my_pending_worker_photo', {}, signal)
  },

  async uploadAvatar(userId: string, file: File, previousUrl?: string, workerConfirmed = false): Promise<'updated' | 'staged'> {
    const invalid = validateUploadFile(file, IMAGE_MIME_TYPES)
    if (invalid) throw new Error(invalid)

    const client = requireSupabase()
    const image = await prepareImage(file, { maxDimension: 512, type: 'image/webp', quality: 0.85 })
    if (workerConfirmed && image === file) throw new Error('No se pudo preparar la foto. Prueba con otra imagen JPG, PNG o WEBP.')
    const path = buildStoragePath(userId, 'avatar', image.type)

    const bucket = client.storage.from(workerConfirmed ? WORKER_PHOTO_BUCKET : AVATAR_BUCKET)
    const upload = await bucket.upload(path, image, { contentType: image.type, cacheControl: workerConfirmed ? '0' : '31536000', upsert: false })
    if (upload.error) throw toDataError(upload.error, 'No se pudo subir la foto. Inténtalo de nuevo.')

    if (workerConfirmed) {
      try {
        const review = await securityRpc<{ id: string; previous_path?: string }>('stage_private_worker_photo', { p_path: path, p_face_photo: true })
        if (review.previous_path) await bucket.remove([review.previous_path]).catch(() => undefined)
        return 'staged'
      } catch (cause) {
        await bucket.remove([path]).catch(() => undefined)
        throw cause
      }
    }
    const { data: urlData } = bucket.getPublicUrl(path)
    const { data, error } = await client
      .from('profiles')
      .update({ avatar_url: urlData.publicUrl })
      .eq('id', userId)
      .select('id')
    if (error || !data || data.length !== 1) {
      // Retira el archivo cargado para evitar que quede huérfano si el perfil no se pudo actualizar.
      await client.storage.from(AVATAR_BUCKET).remove([path])
      throw securityError(error ?? { message: 'profile_not_found' }, 'No se pudo guardar la foto de perfil.')
    }

    const previousPath = ownAvatarPath(previousUrl, userId)
    if (previousPath && previousPath !== path) {
      // La limpieza se intenta sin bloquear el flujo. El archivo anterior que quede puede retirarse después.
      await client.storage.from(AVATAR_BUCKET).remove([previousPath])
    }
    return 'updated'
  },

  async removeAvatar(userId: string, currentUrl?: string): Promise<void> {
    const client = requireSupabase()
    const { data, error } = await client.from('profiles').update({ avatar_url: null }).eq('id', userId).select('id')
    if (error) throw securityError(error, 'No se pudo quitar la foto de perfil.')
    if (!data || data.length !== 1) throw toDataError({ message: 'profile_not_found' })

    const path = ownAvatarPath(currentUrl, userId)
    if (path) await client.storage.from(AVATAR_BUCKET).remove([path])
  },
}

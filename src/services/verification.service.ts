import { toDataError } from '@/features/auth/utils/authErrors'
import { securityError, securityRpc } from '@/services/professionalSecurity.service'
import { requireSupabase } from '@/lib/supabase'
import type {
  IdentityDocument,
  IdentityDocumentKind,
  ProfessionalDocumentKind,
  VerificationStatus,
  WorkerCertificate,
} from '@/types/profile'
import { DOCUMENT_MIME_TYPES, IMAGE_MIME_TYPES, buildStoragePath, prepareImage, validateUploadFile } from '@/utils/files'

/* --------------------------------------------------------------------------
   Certificados y documentos de identidad (migración 0005).
   - Los archivos se guardan en buckets privados bajo `<auth.uid()>/...`. Las
     tablas solo guardan la ruta. Los archivos no son públicos ni se almacenan en Base64.
   - Las políticas RLS de Storage permiten que el titular use URL firmadas de corta duración.
   - El cliente no puede marcar archivos como verificados. El equipo de revisión
     de ChambeaYA! establece review_status y verification_status.
   - Se vuelven a codificar las imágenes antes de cargarlas para retirar los metadatos, como GPS.
   -------------------------------------------------------------------------- */

const CERTIFICATES_BUCKET = 'worker-certificates'
const IDENTITY_BUCKET = 'identity-documents'
const SIGNED_URL_TTL_SECONDS = 60

/** Máximo de certificados por trabajador. Lo impone un disparador de la base de datos y la interfaz aplica el mismo límite. */
export const MAX_CERTIFICATES = 10

export const IDENTITY_DOCUMENT_KINDS: IdentityDocumentKind[] = ['id_front', 'id_back', 'selfie']

interface CertificateRow {
  id: string
  document_kind: ProfessionalDocumentKind | null
  title: string
  issuer: string | null
  issued_on: string | null
  storage_path: string
  review_status: VerificationStatus
  created_at: string
}

const CERTIFICATE_COLUMNS = 'id, document_kind, title, issuer, issued_on, storage_path, review_status, created_at'

interface IdentityDocumentRow {
  kind: IdentityDocumentKind
  storage_path: string
  created_at: string
}

function mapCertificate(row: CertificateRow): WorkerCertificate {
  return {
    id: row.id,
    documentKind: row.document_kind,
    title: row.title,
    issuer: row.issuer,
    issuedOn: row.issued_on,
    storagePath: row.storage_path,
    reviewStatus: row.review_status,
    createdAt: row.created_at,
  }
}

async function signedUrl(bucket: string, path: string): Promise<string> {
  const client = requireSupabase()
  const { data, error } = await client.storage.from(bucket).createSignedUrl(path, SIGNED_URL_TTL_SECONDS)
  if (error || !data) throw toDataError(error, 'No se pudo abrir el archivo. Inténtalo de nuevo.')
  return data.signedUrl
}

async function removeFiles(bucket: string, paths: string[]): Promise<void> {
  if (paths.length === 0) return
  // Se intenta la limpieza sin bloquear el flujo. Si queda un archivo privado huérfano, sigue protegido y puede retirarse más adelante.
  await requireSupabase().storage.from(bucket).remove(paths).catch(() => undefined)
}

function certificateTitle(name: string): string {
  const sanitized = name.normalize('NFC').replace(/[^\p{L}\p{M}\p{N} ._()-]/gu, ' ').replace(/\s+/g, ' ').trim()
  const title = Array.from(sanitized).slice(0, 120).join('').trim()
  return title.length >= 3 && /[\p{L}\p{N}]/u.test(title) ? title : 'Documento profesional'
}

async function matchesDocumentFormat(file: File): Promise<boolean> {
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const matches = (bytes: number[], offset = 0) => bytes.every((value, index) => header[offset + index] === value)
  const ascii = (offset: number, length: number) => String.fromCharCode(...header.subarray(offset, offset + length))
  switch (file.type) {
    case 'application/pdf': return ascii(0, 5) === '%PDF-'
    case 'image/jpeg': return matches([0xff, 0xd8, 0xff])
    case 'image/png': return matches([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    case 'image/webp': return ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP'
    default: return false
  }
}

export const verificationService = {
  /* ------------------------------ Certificados ------------------------------ */

  async listCertificates(userId: string): Promise<WorkerCertificate[]> {
    const client = requireSupabase()
    const { data, error } = await client
      .from('worker_certificates')
      .select(CERTIFICATE_COLUMNS)
      .eq('worker_id', userId)
      .order('created_at', { ascending: false })
    if (error) throw toDataError(error, 'No se pudieron cargar tus documentos profesionales.')
    return ((data ?? []) as CertificateRow[]).map(mapCertificate)
  },

  async addCertificate(userId: string, file: File, uploadId: ReturnType<typeof crypto.randomUUID>, consent: boolean): Promise<WorkerCertificate> {
    const invalid = validateUploadFile(file, DOCUMENT_MIME_TYPES)
    if (invalid) throw new Error(invalid)
    if (!await matchesDocumentFormat(file)) {
      throw new Error('El contenido del archivo no coincide con su formato. Selecciona otro documento.')
    }

    const client = requireSupabase()
    const prepared = await prepareImage(file, { maxDimension: 2000, type: 'image/jpeg', quality: 0.88 })
    const preparedError = validateUploadFile(prepared, DOCUMENT_MIME_TYPES)
    if (preparedError) throw new Error(preparedError)
    const path = buildStoragePath(userId, 'certificate', prepared.type, uploadId)
    const storage = client.storage.from(CERTIFICATES_BUCKET)

    const upload = await storage.upload(path, prepared, { contentType: prepared.type, upsert: false })
    if (upload.error) {
      // Si se perdió la respuesta anterior, vuelve a usar el objeto de este intento.
      const existing = await storage.info(path)
      if (existing.error || !existing.data) throw toDataError(upload.error, 'No se pudo subir el archivo. Inténtalo de nuevo.')
    }

    const { data, error } = await client
      .from('worker_certificates')
      .insert({
        worker_id: userId,
        document_kind: null,
        title: certificateTitle(file.name),
        storage_path: path,
        consent_to_publication: consent,
      })
      .select(CERTIFICATE_COLUMNS)
      .single<CertificateRow>()
    if (error || !data) {
      // La ruta es única. Si la escritura sí llegó al servidor, devuelve el registro existente.
      const existing = await client.from('worker_certificates').select(CERTIFICATE_COLUMNS)
        .eq('worker_id', userId).eq('storage_path', path).maybeSingle<CertificateRow>()
      if (existing.data) return mapCertificate(existing.data)
      // Storage impide borrar objetos que ya están vinculados a un certificado.
      await removeFiles(CERTIFICATES_BUCKET, [path])
      throw toDataError(error, 'No se pudo registrar el documento. Inténtalo de nuevo.')
    }
    return mapCertificate(data)
  },

  async deleteCertificate(certificate: WorkerCertificate): Promise<void> {
    const client = requireSupabase()
    const { data, error } = await client.from('worker_certificates').delete().eq('id', certificate.id).select('id')
    if (error) throw toDataError(error, 'No se pudo eliminar el documento.')
    if (!data || data.length !== 1) throw new Error('El documento ya no existe. Recarga la página.')
    await removeFiles(CERTIFICATES_BUCKET, [certificate.storagePath])
  },

  getCertificateUrl(path: string): Promise<string> {
    return signedUrl(CERTIFICATES_BUCKET, path)
  },

  /* --------------------------- Documentos de identidad --------------------------- */

  async listIdentityDocuments(userId: string): Promise<IdentityDocument[]> {
    const client = requireSupabase()
    const { data, error } = await client
      .from('identity_documents')
      .select('kind, storage_path, created_at')
      .eq('worker_id', userId)
    if (error) throw toDataError(error, 'No se pudieron cargar tus documentos.')
    return ((data ?? []) as IdentityDocumentRow[]).map((row) => ({
      kind: row.kind,
      storagePath: row.storage_path,
      createdAt: row.created_at,
    }))
  },

  /**
   * Carga o reemplaza una imagen de identidad. RLS solo lo permite si el
   * trabajador está en estado 'unverified' o 'rejected'.
   */
  async uploadIdentityDocument(
    userId: string,
    kind: IdentityDocumentKind,
    file: File,
    previous?: IdentityDocument,
  ): Promise<IdentityDocument> {
    const invalid = validateUploadFile(file, IMAGE_MIME_TYPES)
    if (invalid) throw new Error(invalid)

    const client = requireSupabase()
    const image = await prepareImage(file, { maxDimension: 2000, type: 'image/jpeg', quality: 0.9 })
    const path = buildStoragePath(userId, kind, image.type)

    const upload = await client.storage
      .from(IDENTITY_BUCKET)
      .upload(path, image, { contentType: image.type, upsert: false })
    if (upload.error) throw toDataError(upload.error, 'No se pudo subir la imagen. Inténtalo de nuevo.')

    try {
      const data = await securityRpc<IdentityDocumentRow>('save_private_identity_attachment', { p_kind: kind, p_path: path })
      if (previous) await removeFiles(IDENTITY_BUCKET, [previous.storagePath])
      return { kind: data.kind, storagePath: data.storage_path, createdAt: data.created_at }
    } catch (cause) {
      await removeFiles(IDENTITY_BUCKET, [path])
      throw cause
    }
  },

  getIdentityDocumentUrl(path: string): Promise<string> {
    return signedUrl(IDENTITY_BUCKET, path)
  },

  /** Envía la solicitud a revisión manual. El envío deja la identidad pendiente de verificación. */
  async submitIdentityVerification(): Promise<'pending' | 'in_review'> {
    const client = requireSupabase()
    const { data, error } = await client.rpc('submit_identity_verification')
    if (error) throw securityError(error, 'No se pudo enviar la solicitud. Inténtalo de nuevo.')
    if (data !== 'pending' && data !== 'in_review') throw new Error('El servidor no confirmó el envío. Vuelve a consultar el expediente.')
    return data
  },
}

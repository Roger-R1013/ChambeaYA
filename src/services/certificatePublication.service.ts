import { FunctionsHttpError } from '@supabase/supabase-js'
import type { DecisionDetails } from '@/features/admin/DecisionForm'
import { requireSupabase } from '@/lib/supabase'
import type { ProfessionalDocumentKind } from '@/types/profile'
import { IMAGE_MIME_TYPES, prepareImage, validateUploadFile } from '@/utils/files'
import { securityRpc } from './professionalSecurity.service'

export interface Publication {
  id: string; document_id: string; status: 'pending' | 'approved' | 'rejected' | 'withdrawn'; message: string | null; visible: boolean
}

export interface PublicCopy { id: string; document_kind: ProfessionalDocumentKind }
export interface PendingPublication {
  id: string; document_id: string; document_kind: ProfessionalDocumentKind | null; title: string; worker: string; consented_at: string
}
export interface PublicationHistory {
  id: string; title: string; worker: string; consented_at: string; withdrawn_at: string | null; status: 'pending' | 'approved' | 'rejected'
}

type CopyTarget = { scope: 'public'; versionId: string; workerId: string } | { scope: 'owner' | 'admin'; versionId: string }

export const certificatePublication = {
  listMine: (signal: AbortSignal) => securityRpc<Publication[]>('my_certificate_publications', {}, signal),
  listPublic: (workerId: string, signal: AbortSignal) => securityRpc<PublicCopy[]>('public_professional_certificates', { p_worker: workerId }, signal),
  listPending: (offset: number, signal: AbortSignal) => securityRpc<PendingPublication[]>('admin_certificate_publications', { p_offset: offset }, signal),
  listHistory: (offset: number, signal: AbortSignal) => securityRpc<PublicationHistory[]>('admin_certificate_publication_history', { p_offset: offset }, signal),
  withdraw: (id: string) => securityRpc<void>('withdraw_certificate_copy', { p_version: id }),

  async submit({ workerId, documentId, file, versionId, expected, consent }: {
    workerId: string; documentId: string; file: File; versionId: string; expected: string | null; consent: boolean
  }) {
    if (!consent) throw new Error('Confirma que autorizas la publicación de esta versión.')
    const invalid = validateUploadFile(file, IMAGE_MIME_TYPES)
    if (invalid) throw new Error(invalid)
    const prepared = await prepareImage(file, { maxDimension: 2400, type: 'image/jpeg', quality: 0.9 })
    if (prepared === file || validateUploadFile(prepared, ['image/jpeg'])) throw new Error('No se pudo preparar una copia de imagen válida de hasta 5 MB.')
    await securityRpc<string>('begin_certificate_copy', { p_document: documentId, p_version: versionId, p_expected: expected })
    const upload = await requireSupabase().storage.from('professional-certificate-copies')
      .upload(`${workerId}/${versionId}.jpg`, prepared, { contentType: 'image/jpeg', upsert: false })
    try {
      // Si se perdió la respuesta de la carga, la RPC comprueba el objeto inmutable de este intento.
      await securityRpc<void>('submit_certificate_copy', { p_version: versionId, p_expected: expected, p_consent: consent })
    } catch (error) {
      if (upload.error && error instanceof Error && error.message.includes('copia')) {
        throw new Error('No se pudo guardar la copia para publicación. Vuelve a intentarlo.', { cause: error })
      }
      throw error
    }
  },

  async open(target: CopyTarget, signal: AbortSignal): Promise<Blob> {
    const { data, error } = await requireSupabase().functions.invoke<Blob>('open-certificate-copy', { body: target, signal })
    if (error instanceof FunctionsHttpError && error.context instanceof Response) {
      if (error.context.status === 422) throw new Error('La copia no tiene un formato de imagen apto para publicación.')
      if (error.context.status === 403 && target.scope === 'admin') throw new Error('Confirma tu segundo factor y comprueba que la versión sigue pendiente.')
      if (error.context.status === 404) throw new Error('La copia ya no está disponible.')
    }
    if (error || !(data instanceof Blob) || data.type !== 'image/jpeg') throw new Error('No se pudo abrir la copia. Vuelve a intentarlo.')
    return data
  },

  review(id: string, approve: boolean, details: DecisionDetails, confirmed: boolean, kind: ProfessionalDocumentKind | null) {
    return securityRpc<void>('admin_review_certificate_copy', {
      p_version: id, p_event: details.id, p_action: approve ? 'publication_approve' : 'publication_reject',
      p_message: details.message, p_note: details.note, p_reasons: details.reasons, p_other: details.other,
      p_checks: confirmed, p_kind: kind,
    })
  },
}

import { BadgeCheck, CircleDashed, Clock3, FileWarning, type LucideIcon } from 'lucide-react'
import type { BadgeTone } from '@/components/ui/Badge'
import type { VerificationStatus } from '@/types/profile'

interface VerificationMeta {
  label: string
  description: string
  tone: BadgeTone
  icon: LucideIcon
}

/**
 * Texto visible para `worker_profiles.verification_status`. Solo el proceso
 * de revisión puede cambiar este estado, que la base de datos protege.
 * La aplicación indica que se comprobó la identidad únicamente con el estado 'verified'.
 */
export const VERIFICATION_META: Record<VerificationStatus, VerificationMeta> = {
  unverified: {
    label: 'Incompleto',
    description: 'Completa tu registro profesional para solicitar una revisión.',
    tone: 'neutral',
    icon: CircleDashed,
  },
  pending: {
    label: 'Pendiente de revisión',
    description: 'Tu solicitud está en la bandeja del equipo de ChambeaYA!.',
    tone: 'warning',
    icon: Clock3,
  },
  in_review: {
    label: 'En revisión',
    description: 'Tus documentos están siendo revisados por el equipo de ChambeaYA!.',
    tone: 'warning',
    icon: Clock3,
  },
  corrections: {
    label: 'Requiere correcciones',
    description: 'Consulta las indicaciones del equipo y vuelve a enviar tu registro.',
    tone: 'accent',
    icon: FileWarning,
  },
  verified: {
    label: 'Verificado',
    description: 'Tu identidad fue revisada y aprobada por el equipo de ChambeaYA!.',
    tone: 'success',
    icon: BadgeCheck,
  },
  rejected: {
    label: 'Rechazado',
    description: 'La revisión no fue aprobada. Reemplaza las imágenes necesarias y vuelve a enviar la solicitud.',
    tone: 'accent',
    icon: FileWarning,
  },
}

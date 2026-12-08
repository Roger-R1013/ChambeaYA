type CorrectionSection = 'personal' | 'photo' | 'identity' | 'face' | 'professional' | 'location' | 'certificates'
type Reason = readonly [id: string, label: string, instruction: string, section?: CorrectionSection]
type Group = readonly [label: string, reasons: readonly Reason[]]

const photo: Group = ['Fotografía pública', [
  ['photo_quality', 'Foto oscura, borrosa o recortada', 'Sube una foto nítida, con buena luz y el rostro completo.', 'photo'],
  ['photo_subject', 'Rostro cubierto, grupo o imagen ajena', 'Sube una foto reciente donde aparezcas únicamente tú y se vea tu rostro.', 'photo'],
  ['photo_private', 'La imagen muestra un documento o datos privados', 'Sustituye la foto del perfil por un retrato sin documentos ni datos personales.', 'photo'],
]]

const certificates: Group = ['Documentos profesionales', [
  ['certificate_quality', 'Archivo ilegible o incompleto', 'Presenta una copia completa y legible del documento.', 'certificates'],
  ['certificate_scope', 'El archivo no respalda el perfil o no corresponde al titular', 'Si deseas presentarlo, adjunta un documento profesional que te corresponda.', 'certificates'],
  ['certificate_privacy', 'La versión contiene información privada', 'Prepara una copia para publicación sin datos personales innecesarios.', 'certificates'],
]]

const corrections: readonly Group[] = [
  ['Información personal', [
    ['name', 'Nombre o apellidos', 'Corrige tu nombre y apellidos para que coincidan con tu carnet.', 'personal'],
    ['phone', 'Número de teléfono', 'Revisa el número de teléfono registrado y completa su verificación si corresponde.', 'personal'],
  ]], photo,
  ['Carnet de identidad', [
    ['identity_number', 'Número de carnet o complemento', 'Revisa el número de carnet y su complemento, si corresponde.', 'identity'],
    ['identity_front', 'Anverso del carnet', 'Sube una foto legible y completa del anverso del carnet.', 'identity'],
    ['identity_back', 'Reverso del carnet', 'Sube una foto legible y completa del reverso del carnet.', 'identity'],
  ]],
  ['Captura facial', [['face', 'Captura ausente o no apta', 'Repite la captura facial en un lugar iluminado y sin cubrir el rostro.', 'face']]],
  ['Información profesional', [['professional', 'Información profesional incompleta o imprecisa', 'Revisa tu descripción, categorías, experiencia y modalidad de cobro.', 'professional']]],
  ['Ubicación de seguridad', [['location', 'Ubicación ausente, imprecisa o desactualizada', 'Vuelve a capturar tu ubicación de seguridad con buena precisión.', 'location']]],
]

const rejection: Group = ['Hallazgos comprobados', [
  ['identity_mismatch', 'Identidad incompatible comprobada', 'La información presentada no permitió validar la titularidad del expediente.'],
  ['document_altered', 'Alteración documental comprobada', 'El expediente no cumple los requisitos de integridad documental.'],
  ['duplicate_identity', 'Duplicidad de identidad comprobada', 'No pudimos aprobar el expediente por una incompatibilidad en la verificación de identidad.'],
  ['verified_violation', 'Incumplimiento grave comprobado', 'La revisión confirmó un incumplimiento de los requisitos de seguridad de la plataforma.'],
]]

const restrictions: Group = ['Motivo de la restricción', [
  ['verified_violation', 'Incumplimiento grave comprobado', 'La medida se tomó tras revisar un incumplimiento de las reglas de la plataforma.'],
  ['service_risk', 'Riesgo comprobado para una contratación', 'La medida limita futuras contrataciones por razones de seguridad.'],
  ['identity_mismatch', 'Uso indebido de identidad comprobado', 'La medida se tomó tras comprobar una incompatibilidad en la identidad.'],
]]

const other: Group = ['Motivo adicional', [['other', 'Otro motivo', '']]]

interface Template {
  message?: string
  groups?: readonly Group[]
  internal?: boolean
  internalPrompt?: string
  multiple?: boolean
  list?: boolean
  includeOther?: boolean
}

export const decisionTemplates = {
  professional_start: { message: 'Tu solicitud ha pasado a revisión. Nuestro equipo está comprobando tus datos y documentos. Puedes consultar el estado en tu cuenta de ChambeaYA!.' },
  professional_approve: { message: '¡Tu cuenta profesional está aprobada! Ya puedes configurar tu zona de trabajo y tu disponibilidad para recibir solicitudes en ChambeaYA!.' },
  professional_corrections: { message: 'Revisamos tu expediente. Para continuar con la habilitación, actualiza lo siguiente:', groups: [...corrections, other], multiple: true, list: true, includeOther: true },
  professional_reject: { message: 'Revisamos tu expediente y no podemos aprobar tu solicitud. Si necesitas orientación, contacta al equipo de ChambeaYA!.', groups: [rejection, other], internal: true, multiple: true },
  professional_replace_photo: { message: 'Para continuar con tu expediente, necesitamos que sustituyas la fotografía de perfil.', groups: [photo, other], multiple: true, list: true, includeOther: true },
  professional_location_exception: { message: 'Autorizamos una alternativa para comprobar la ubicación de tu registro. Puedes continuar desde tu expediente.', internal: true },
  professional_face_exception: { message: 'Autorizamos una alternativa para la comprobación facial. Puedes continuar desde tu expediente.', internal: true },
  professional_reopen: { message: 'Reabrimos tu expediente para revisar cambios en tu información. Consulta el registro profesional para continuar.', internal: true },
  photo_approve: { message: '¡Aprobamos tu foto de perfil! La imagen ya se puede usar en tu cuenta de ChambeaYA!.' },
  photo_replace: { message: 'Revisamos tu foto. Para aprobarla, necesitamos una nueva imagen:', groups: [photo, other], multiple: true, list: true, includeOther: true },
  document_approve: { message: 'Aprobamos tu documento profesional. Puedes consultarlo en tu cuenta. Su original sigue siendo privado.' },
  document_corrections: { message: 'Revisamos tu documento profesional. Si deseas presentarlo de nuevo, considera estas indicaciones:', groups: [certificates, other], multiple: true, list: true, includeOther: true },
  document_reject: { message: 'Revisamos tu documento profesional y esta vez no pudimos aprobarlo. Puedes presentar otro si deseas respaldar tu experiencia.', groups: [certificates, other], internal: true, multiple: true },
  publication_approve: { message: 'Aprobamos la versión que autorizaste para tu perfil público. Puedes retirar el permiso desde tus documentos profesionales.' },
  publication_reject: { message: 'La versión presentada requiere cambios para publicarse. Tu documento original conserva su estado.', groups: [certificates, other], internal: true, multiple: true, list: true },
  account_suspend: { message: 'Tu cuenta tiene una restricción para futuras contrataciones. Para conocer cómo solicitar una revisión, contacta al equipo de ChambeaYA!.', groups: [restrictions, other], internal: true },
  account_restore: { message: 'Levantamos la suspensión de tu cuenta. Consulta el estado de tu perfil y tu disponibilidad para continuar.', internal: true },
  report_reviewing: { message: 'Gracias por tu reporte. El equipo comenzó a revisarlo y puedes consultar su estado desde tu cuenta.', internal: true },
  report_needs_info: { message: 'Estamos revisando tu reporte y necesitamos más información. Contacta al equipo de ChambeaYA! para ampliar los detalles.', internal: true },
  report_resolved: { message: 'Terminamos de revisar tu reporte y registramos el resultado. Gracias por informarnos.', internal: true },
  report_dismissed: { message: 'Concluimos la revisión con la información disponible. Si tienes información nueva, puedes comunicarte con el equipo de ChambeaYA!.', internal: true },
  alert_resolve: { internal: true, internalPrompt: 'Señal revisada: […]. Comprobación realizada: […]. Resultado y seguimiento, si corresponde: […].' },
  evidence_preserve: { internal: true, internalPrompt: 'Evidencia y motivo de la decisión: […]. Necesidad de conservación y próximo control, si corresponde: […].' },
} satisfies Record<string, Template>

export type DecisionAction = keyof typeof decisionTemplates

export function getDecisionTemplate(action: DecisionAction): Template {
  return decisionTemplates[action]
}

export function buildDecisionMessage(action: DecisionAction, selected: readonly string[], explanation: string) {
  const { message = '', groups = [], list, includeOther } = getDecisionTemplate(action)
  if (!message || !selected.length) return message
  const instructions = groups.flatMap(([, reasons]) => reasons)
    .filter(([id]) => selected.includes(id))
    .map(([id, , instruction]) => id === 'other' && includeOther ? explanation.trim() : instruction)
    .filter(Boolean)
  return instructions.length ? `${message}\n\n${list ? instructions.map((instruction) => `• ${instruction}`).join('\n') : instructions.join(' ')}` : message
}

export function correctionSections(selected: readonly string[]) {
  return [...new Set([...corrections, certificates].flatMap(([, reasons]) => reasons)
    .flatMap(([id, , , section]) => section && selected.includes(id) ? [section] : []))]
}

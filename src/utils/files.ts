/* --------------------------------------------------------------------------
   Validaciones en el navegador y preparación de imágenes para la carga.
   Los buckets de Storage vuelven a verificar el tamaño y el tipo MIME (migraciones 0004/0005).
   Estas comprobaciones permiten mostrar un mensaje claro e inmediato.
   -------------------------------------------------------------------------- */

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024

export const IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const
export const DOCUMENT_MIME_TYPES = [...IMAGE_MIME_TYPES, 'application/pdf'] as const

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
}

/** Devuelve un mensaje de error en español o undefined si el archivo es válido. */
export function validateUploadFile(file: File, allowed: readonly string[]): string | undefined {
  if (!allowed.includes(file.type)) {
    return allowed.includes('application/pdf')
      ? 'Formato no admitido. Sube una imagen JPG, PNG o WEBP, o un archivo PDF.'
      : 'Formato no admitido. Sube una imagen JPG, PNG o WEBP.'
  }
  if (file.size === 0) return 'El archivo está vacío.'
  if (file.size > MAX_UPLOAD_BYTES) return 'El archivo supera el tamaño máximo de 5 MB.'
  return undefined
}

/**
 * Genera `<ownerId>/<prefix>-<random>.<ext>`. La extensión se obtiene del tipo MIME.
 * Ignorar el nombre del archivo aportado por el usuario evita que este introduzca rutas.
 */
export function buildStoragePath(ownerId: string, prefix: string, mimeType: string, uploadId = crypto.randomUUID()): string {
  const extension = EXTENSION_BY_MIME[mimeType] ?? 'bin'
  return `${ownerId}/${prefix}-${uploadId}.${extension}`
}

export interface PrepareImageOptions {
  /** Lado mayor medido en píxeles después del redimensionamiento. */
  maxDimension: number
  type: 'image/jpeg' | 'image/webp'
  quality: number
}

/**
 * Vuelve a codificar la imagen con un lienzo, aplica la orientación EXIF,
 * limita sus dimensiones y retira los metadatos, incluida la ubicación GPS.
 * Si el navegador no puede decodificar la imagen, devuelve el archivo original.
 */
export async function prepareImage(file: File, { maxDimension, type, quality }: PrepareImageOptions): Promise<File> {
  if (!file.type.startsWith('image/')) return file

  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new Error('No se pudo leer la imagen. Prueba con otro archivo JPG, PNG o WEBP.')
  }

  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))

  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) {
    bitmap.close()
    return file
  }
  if (type === 'image/jpeg') {
    // JPEG no admite transparencia, así que primero se pinta un fondo blanco.
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
  }
  context.drawImage(bitmap, 0, 0, width, height)
  bitmap.close()

  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality))
  if (!blob || blob.type !== type) {
    // Si el navegador carece del codificador, por ejemplo, Safari antiguo con WEBP, vuelve a intentarlo con JPEG.
    if (type !== 'image/jpeg') return prepareImage(file, { maxDimension, type: 'image/jpeg', quality })
    return file
  }
  return new File([blob], `image.${EXTENSION_BY_MIME[type]}`, { type })
}

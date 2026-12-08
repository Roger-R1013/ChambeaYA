export const MAX_COPY_BYTES = 5 * 1024 * 1024

// Conserva únicamente la estructura de imagen. Excluye EXIF, ICC, comentarios y datos anexados.
export function cleanCertificateJpeg(bytes: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (bytes.length < 16 || bytes.length > MAX_COPY_BYTES || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  const output = new Uint8Array(bytes.length)
  output.set(bytes.subarray(0, 2))
  let written = 2
  let position = 2
  let frame = false
  let scan = false
  while (position < bytes.length) {
    const start = position
    if (bytes[position++] !== 0xff) return null
    while (bytes[position] === 0xff) position++
    const marker = bytes[position++]
    if (marker === 0xd9) {
      if (!frame || !scan || position !== bytes.length) return null
      output.set([0xff, 0xd9], written)
      return output.slice(0, written + 2)
    }
    const length = bytes[position] * 256 + bytes[position + 1]
    if (!Number.isFinite(length) || length < 2 || position + length > bytes.length) return null
    const end = position + length
    const metadata = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = bytes[position + 3] * 256 + bytes[position + 4]
      const width = bytes[position + 5] * 256 + bytes[position + 6]
      const components = bytes[position + 7]
      if (frame || bytes[position + 2] !== 8 || length !== 8 + 3 * components ||
        ![1, 3, 4].includes(components) || height < 1 || width < 1 || height > 2400 || width > 2400) return null
      frame = true
    } else if (marker === 0xda) {
      const components = bytes[position + 2]
      if (!frame || components < 1 || components > 4 || length !== 6 + 2 * components) return null
      scan = true
    } else if (!metadata && ![0xc4, 0xdb, 0xdd].includes(marker)) return null
    position = end
    if (marker === 0xda) {
      while (position < bytes.length) {
        if (bytes[position++] !== 0xff) continue
        const next = bytes[position]
        if (next === 0 || (next >= 0xd0 && next <= 0xd7)) position++
        else { position--; break }
      }
      if (position === end) return null
    }
    if (!metadata) {
      output.set(bytes.subarray(start, position), written)
      written += position - start
    }
  }
  return null
}

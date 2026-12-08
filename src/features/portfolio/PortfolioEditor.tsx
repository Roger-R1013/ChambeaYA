import { useEffect, useRef, useState } from 'react'
import { Camera, ImagePlus, Trash2 } from 'lucide-react'
import { Alert } from '@/components/ui/Alert'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Textarea } from '@/components/ui/Textarea'
import { WorkDialog } from '@/features/workers/components/WorkDialog'
import { MAX_POST_PHOTOS, portfolio, type PortfolioPost } from '@/services/portfolio.service'
import { IMAGE_MIME_TYPES, validateUploadFile } from '@/utils/files'
import { PortfolioPhoto } from './PortfolioGallery'

type SelectedPhoto = { id: string; file?: File }

function LocalPreview({ file }: { file: File }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const preview = URL.createObjectURL(file)
    // El navegador crea la URL una vez por archivo y la libera al quitar la miniatura.
    const frame = requestAnimationFrame(() => setUrl(preview))
    return () => { cancelAnimationFrame(frame); URL.revokeObjectURL(preview) }
  }, [file])
  return url && <img src={url} alt={file.name} className="aspect-square w-full rounded-md object-cover" />
}

export function PortfolioEditor({ post, onClose, onSaved }: { post?: PortfolioPost; onClose: () => void; onSaved: () => void }) {
  const [id] = useState(() => post?.id ?? crypto.randomUUID())
  const revision = useRef<string | null>(null)
  const [title, setTitle] = useState(post?.title ?? '')
  const [description, setDescription] = useState(post?.description ?? '')
  const [photos, setPhotos] = useState<SelectedPhoto[]>(() => post?.photos.map((id) => ({ id })) ?? [])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const gallery = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)

  function add(files: FileList | null) {
    if (!files?.length) return
    const selected = Array.from(files)
    if (photos.length + selected.length > MAX_POST_PHOTOS) { setError('Puedes incluir hasta 5 fotografías.'); return }
    const invalid = selected.map((file) => validateUploadFile(file, IMAGE_MIME_TYPES)).find(Boolean)
    if (invalid) { setError(invalid); return }
    revision.current = null
    setError('')
    setPhotos([...photos, ...selected.map((file) => ({ file, id: crypto.randomUUID() }))])
  }

  async function save() {
    if (busy || !photos.length || !title.trim()) return
    setBusy(true)
    setError('')
    revision.current ??= crypto.randomUUID()
    try {
      for (const photo of photos) {
        if (photo.file) await portfolio.upload(id, photo.id, photo.file)
      }
      await portfolio.save({ id, expected: post?.revision ?? null, revision: revision.current,
        title, description, photos: photos.map(({ id }) => id) })
      onSaved()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo guardar la publicación.')
    } finally { setBusy(false) }
  }

  return <WorkDialog title={post ? 'Editar trabajo realizado' : 'Añadir trabajo realizado'} busy={busy} onDismiss={onClose} wide>
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void save() }}>
      <label className="block text-label font-semibold">Título<Input maxLength={100} required value={title} disabled={busy}
        onChange={(event) => { revision.current = null; setTitle(event.target.value) }} /></label>
      <label className="block text-label font-semibold">Descripción (opcional)<Textarea maxLength={500} rows={3}
        value={description} disabled={busy} onChange={(event) => { revision.current = null; setDescription(event.target.value) }} /></label>
      <p className="text-caption text-ink-muted">Puedes publicar hasta 5 fotos JPG, PNG o WEBP de hasta 5 MB cada una. Obtén permiso antes de compartir fotos que incluyan información privada de tus clientes.</p>
      <input hidden ref={gallery} type="file" accept={IMAGE_MIME_TYPES.join(',')} multiple
        onChange={(event) => { add(event.currentTarget.files); event.currentTarget.value = '' }} />
      <input hidden ref={camera} type="file" accept={IMAGE_MIME_TYPES.join(',')} capture="environment"
        onChange={(event) => { add(event.currentTarget.files); event.currentTarget.value = '' }} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" leftIcon={ImagePlus} disabled={busy || photos.length >= MAX_POST_PHOTOS}
          onClick={() => gallery.current?.click()}>Elegir fotos</Button>
        <Button size="sm" variant="outline" leftIcon={Camera} className="sm:hidden" disabled={busy || photos.length >= MAX_POST_PHOTOS}
          onClick={() => camera.current?.click()}>Tomar foto</Button>
      </div>
      {photos.length > 0 && <ul className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        {photos.map(({ id, file }, index) => <li key={id} className="min-w-0 space-y-1">
          {file ? <LocalPreview file={file} /> : <PortfolioPhoto id={id} alt={`Foto ${index + 1}`}
            className="aspect-square w-full overflow-hidden rounded-md bg-surface-muted object-cover" />}
          <Button size="sm" variant="ghost" fullWidth leftIcon={Trash2} disabled={busy} aria-label={`Quitar foto ${index + 1}`}
            onClick={() => { revision.current = null; setPhotos(photos.filter((photo) => photo.id !== id)) }}>Quitar</Button>
        </li>)}
      </ul>}
      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!title.trim() || photos.length === 0} isLoading={busy}>
          {post ? 'Guardar cambios' : 'Publicar trabajo'}
        </Button>
        <Button variant="ghost" disabled={busy} onClick={onClose}>Cancelar</Button>
      </div>
    </form>
  </WorkDialog>
}

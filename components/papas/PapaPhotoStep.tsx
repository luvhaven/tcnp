'use client'

import { useRef, useState } from 'react'
import { Camera, Crop, Loader2, Trash2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { HeadshotCropDialog } from '@/components/profile/HeadshotCropDialog'
import { PHOTO_INPUT_ACCEPT, UPLOAD_RULES, validateUploadFiles } from '@/lib/security/upload-validation'
import { photoExtension, PHOTO_TOO_LARGE_MESSAGE } from '@/lib/photo-upload'
import { makePhotoThumb } from '@/lib/photo-thumb-upload'
import { looksLikeImage, PHOTO_CANNOT_OPEN_MESSAGE } from '@/lib/headshot-image'
import { notifyError } from '@/lib/notify'

/** Width and height of the saved Papa photo. Every place it shows is a square or a circle. */
const PAPA_PHOTO_SIZE = 800

type PapaPhotoStepProps = {
  papa: { id: string; full_name: string; title?: string | null; profile_photo_url?: string | null }
  onUploaded: (url: string | null) => void
  onDone: () => void
  /** Label for the finish button, e.g. "Skip for now" before a photo exists. */
  doneLabel?: string
}

/**
 * Upload, re-frame or replace a Papa's profile photo. Shown right after a Papa
 * is created and from the details view. Every photo goes through the cropper
 * first: a full-length photo used to be cut to its middle, which showed the
 * body and not the face.
 */
export default function PapaPhotoStep({ papa, onUploaded, onDone, doneLabel }: PapaPhotoStepProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [photoUrl, setPhotoUrl] = useState<string | null>(papa.profile_photo_url ?? null)
  // The photo being framed: one just picked, or the saved one opened again.
  const [framing, setFraming] = useState<File | null>(null)

  const choosePhoto = () => inputRef.current?.click()

  const startFraming = (picked: File) => {
    if (!looksLikeImage(picked)) {
      toast.error(PHOTO_CANNOT_OPEN_MESSAGE)
      return
    }
    setFraming(picked)
  }

  // Opens the saved photo in the cropper, so a photo added before framing
  // existed (or framed badly) can be fixed without finding the original again.
  const reframeSaved = async () => {
    if (!photoUrl) return
    setBusy(true)
    try {
      const res = await fetch(photoUrl)
      if (!res.ok) throw new Error('Photo could not be loaded')
      const blob = await res.blob()
      setFraming(new File([blob], 'papa-photo', { type: blob.type || 'image/jpeg' }))
    } catch {
      toast.error("The saved photo couldn't be opened. Choose the photo again to frame it.")
    } finally {
      setBusy(false)
    }
  }

  // The cropper hands back a square WebP or JPEG of the framed area, so HEIC photos
  // and 12 MB camera files never reach the function (Vercel refuses bodies
  // over 4.5 MB, and a stored HEIC is a broken image on Android and Windows).
  const upload = async (framed: Blob) => {
    setFraming(null)
    setBusy(true)
    try {
      const type = framed.type === 'image/webp' ? 'image/webp' : 'image/jpeg'
      const file = new File([framed], `papa-photo.${photoExtension({ type })}`, { type, lastModified: Date.now() })
      const invalid = validateUploadFiles([file], UPLOAD_RULES.functionPhoto)
      if (invalid) {
        toast.error(invalid)
        return
      }
      const body = new FormData()
      body.append('file', file)
      // A small copy for the Papa list (lib/photo-thumb.ts); the photo is saved without one if it cannot be made.
      const thumb = await makePhotoThumb(file)
      if (thumb) body.append('thumb', new File([thumb], 'papa-photo.thumb', { type: thumb.type }))
      const res = await fetch(`/api/papas/${papa.id}/photo`, { method: 'POST', body })
      const json = await res.json().catch(() => ({}))
      if (res.status === 413) throw new Error(PHOTO_TOO_LARGE_MESSAGE)
      if (!res.ok) throw new Error(json.error || 'Failed to upload photo')
      setPhotoUrl(json.profile_photo_url)
      onUploaded(json.profile_photo_url)
      toast.success('Photo saved')
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'UserFacingError') notifyError(error, 'Failed to upload photo')
      else toast.error(error instanceof Error && error.message ? error.message : 'Failed to upload photo')
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    setBusy(true)
    try {
      const res = await fetch(`/api/papas/${papa.id}/photo`, { method: 'DELETE' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Failed to remove photo')
      setPhotoUrl(null)
      onUploaded(null)
    } catch (error: any) {
      toast.error(error?.message || 'Failed to remove photo')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-col items-center gap-5 py-4 text-center">
      <div>
        <h3 className="text-lg font-semibold">Add a photo for {papa.title ? `${papa.title} ` : ''}{papa.full_name}</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Officers use this photo to recognise the Papa at arrival and on stage.
          After you choose one, drag and zoom so the face fills the frame.
        </p>
      </div>

      <button
        type="button"
        onClick={choosePhoto}
        disabled={busy}
        className="relative flex h-44 w-44 items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-warning-edge/40 bg-warning-wash text-warning-text transition-colors hover:border-warning-edge disabled:opacity-60"
        aria-label={photoUrl ? 'Replace photo' : 'Choose photo'}
      >
        {photoUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photoUrl} alt={papa.full_name} className="h-full w-full object-cover object-top" />
        ) : (
          <span className="flex flex-col items-center gap-2 text-sm font-medium">
            <Camera className="h-8 w-8" />
            Tap to choose a photo
          </span>
        )}
        {busy && (
          <span className="absolute inset-0 flex items-center justify-center bg-background/70">
            <Loader2 className="h-6 w-6 animate-spin" />
          </span>
        )}
      </button>

      <input
        ref={inputRef}
        type="file"
        accept={PHOTO_INPUT_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) startFraming(file)
        }}
      />

      <div className="flex flex-wrap justify-center gap-2">
        {photoUrl && (
          <Button type="button" variant="outline" onClick={() => void reframeSaved()} disabled={busy} className="gap-1.5">
            <Crop className="h-4 w-4" />
            Adjust framing
          </Button>
        )}
        <Button type="button" variant="outline" onClick={choosePhoto} disabled={busy} className="gap-1.5">
          <Upload className="h-4 w-4" />
          {photoUrl ? 'Replace photo' : 'Upload photo'}
        </Button>
        {photoUrl && (
          <Button type="button" variant="ghost" onClick={remove} disabled={busy} className="gap-1.5 text-destructive">
            <Trash2 className="h-4 w-4" />
            Remove
          </Button>
        )}
        <Button type="button" onClick={onDone} disabled={busy}>
          {photoUrl ? 'Continue' : (doneLabel ?? 'Skip for now')}
        </Button>
      </div>

      <HeadshotCropDialog
        file={framing}
        open={!!framing}
        onClose={() => setFraming(null)}
        onCropped={(blob) => void upload(blob)}
        onChooseAnother={() => { setFraming(null); choosePhoto() }}
        title="Frame the face"
        description="Drag the photo and zoom in until the face fills the frame. Only the framed area is kept."
        shape="square"
        outputSize={PAPA_PHOTO_SIZE}
      />
    </div>
  )
}

import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { canManagePapas } from '@/lib/utils'
import { UPLOAD_RULES, validateUploadFiles } from '@/lib/security/upload-validation'
import { photoName, photoThumbName, photoThumbOf } from '@/lib/photo-thumb'

const BUCKET = 'vip-photos'

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
}

/**
 * Upload (POST) or remove (DELETE) a Papa's profile photo. Runs with the
 * service role after checking the caller can manage Papas, so Papa managers
 * don't also need Victor's storage policy on the vip-photos bucket.
 */
async function authorize() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) }

  const { data: profile } = await supabase
    .from('users')
    .select('role, has_admin_access, activation_status, is_active')
    .eq('id', user.id)
    .single()

  if (!profile || profile.activation_status !== 'active' || profile.is_active === false) {
    return { error: NextResponse.json({ error: 'Account is inactive or unavailable' }, { status: 403 }) }
  }
  if (!canManagePapas(profile.role, profile.has_admin_access)) {
    return { error: NextResponse.json({ error: 'You are not authorized to manage Papas' }, { status: 403 }) }
  }
  return { error: null }
}

async function loadPapa(adminClient: ReturnType<typeof createAdminClient>, papaId: string) {
  const { data } = await adminClient
    .from('papas')
    .select('id, profile_photo_url, is_deleted')
    .eq('id', papaId)
    .maybeSingle()
  return data && !data.is_deleted ? data : null
}

function storagePathFromUrl(url: string | null): string | null {
  if (!url) return null
  const marker = `/object/public/${BUCKET}/`
  const index = url.indexOf(marker)
  return index === -1 ? null : decodeURIComponent(url.slice(index + marker.length))
}

/**
 * The stored file behind a photo that was just replaced or removed, or null
 * when it must stay: a Papa used again on another programme has the same photo
 * on both records (lib/papa-reuse.ts). When that cannot be checked it stays too;
 * a spare file is better than a missing face.
 */
async function unusedPhotoPath(adminClient: ReturnType<typeof createAdminClient>, url: string | null): Promise<string | null> {
  const path = storagePathFromUrl(url)
  if (!url || !path) return null
  const { data, error } = await adminClient.from('papas').select('id').eq('profile_photo_url', url).limit(1)
  return error || !data || data.length > 0 ? null : path
}

/** A stored photo and, when it has one, its small copy. */
function withThumb(path: string): string[] {
  const thumb = photoThumbOf(path)
  return thumb ? [path, thumb] : [path]
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: papaId } = await params
    const auth = await authorize()
    if (auth.error) return auth.error

    const form = await req.formData()
    const file = form.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No photo was provided' }, { status: 400 })
    }
    // The client shrinks photos to a WebP or JPEG first (lib/photo-upload.ts). This
    // rule refuses HEIC (broken on Android and Windows) and stays under
    // Vercel's 4.5 MB function body limit.
    const invalid = validateUploadFiles([file], UPLOAD_RULES.functionPhoto)
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 })

    const adminClient = createAdminClient()
    const papa = await loadPapa(adminClient, papaId)
    if (!papa) return NextResponse.json({ error: 'Papa not found' }, { status: 404 })

    const ext = EXTENSIONS[file.type.toLowerCase()] ?? 'jpg'
    const base = `papas/${papaId}-${Date.now()}`
    // The small copy for lists (lib/photo-thumb.ts) is stored first: the photo
    // is named as having one only when that worked.
    const thumb = form.get('thumb')
    let hasThumb = false
    if (thumb instanceof File && thumb.size > 0 && thumb.size <= 200 * 1024 && /^image\/(jpeg|webp)$/.test(thumb.type)) {
      const { error: thumbError } = await adminClient.storage
        .from(BUCKET)
        .upload(photoThumbName(base), thumb, { contentType: thumb.type, cacheControl: '31536000', upsert: false })
      hasThumb = !thumbError
    }
    const path = photoName(base, ext, hasThumb)
    const { error: uploadError } = await adminClient.storage
      .from(BUCKET)
      .upload(path, file, { contentType: file.type, cacheControl: '31536000', upsert: false })
    if (uploadError) throw uploadError

    const { data: { publicUrl } } = adminClient.storage.from(BUCKET).getPublicUrl(path)
    const { error: updateError } = await adminClient
      .from('papas')
      .update({ profile_photo_url: publicUrl })
      .eq('id', papaId)
    if (updateError) {
      await adminClient.storage.from(BUCKET).remove(withThumb(path))
      throw updateError
    }

    const previous = await unusedPhotoPath(adminClient, papa.profile_photo_url)
    if (previous) await adminClient.storage.from(BUCKET).remove(withThumb(previous))

    return NextResponse.json({ profile_photo_url: publicUrl })
  } catch (error) {
    console.error('Papa photo upload failed:', error)
    return NextResponse.json({ error: 'Failed to upload photo' }, { status: 500 })
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id: papaId } = await params
    const auth = await authorize()
    if (auth.error) return auth.error

    const adminClient = createAdminClient()
    const papa = await loadPapa(adminClient, papaId)
    if (!papa) return NextResponse.json({ error: 'Papa not found' }, { status: 404 })

    const { error } = await adminClient.from('papas').update({ profile_photo_url: null }).eq('id', papaId)
    if (error) throw error

    const previous = await unusedPhotoPath(adminClient, papa.profile_photo_url)
    if (previous) await adminClient.storage.from(BUCKET).remove(withThumb(previous))

    return NextResponse.json({ profile_photo_url: null })
  } catch (error) {
    console.error('Papa photo removal failed:', error)
    return NextResponse.json({ error: 'Failed to remove photo' }, { status: 500 })
  }
}

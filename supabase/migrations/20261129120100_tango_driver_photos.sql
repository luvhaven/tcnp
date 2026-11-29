-- Driver profiles get a photo. tango_drivers is a small table (a few dozen
-- rows), so adding a nullable column is instant. Photos live in a public
-- bucket like officer headshots; only Tango coordinators and Command or
-- admins may upload, replace or remove them.
ALTER TABLE public.tango_drivers ADD COLUMN IF NOT EXISTS photo_url text;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('tango-driver-photos', 'tango-driver-photos', true, 5242880, ARRAY['image/jpeg', 'image/png', 'image/webp'])
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS tango_driver_photos_select ON storage.objects;
CREATE POLICY tango_driver_photos_select ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'tango-driver-photos');
DROP POLICY IF EXISTS tango_driver_photos_insert ON storage.objects;
CREATE POLICY tango_driver_photos_insert ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'tango-driver-photos' AND (public.is_admin() OR public.can_coordinate_unit('tango')));
DROP POLICY IF EXISTS tango_driver_photos_update ON storage.objects;
CREATE POLICY tango_driver_photos_update ON storage.objects FOR UPDATE TO authenticated
  USING (bucket_id = 'tango-driver-photos' AND (public.is_admin() OR public.can_coordinate_unit('tango')));
DROP POLICY IF EXISTS tango_driver_photos_delete ON storage.objects;
CREATE POLICY tango_driver_photos_delete ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'tango-driver-photos' AND (public.is_admin() OR public.can_coordinate_unit('tango')));

NOTIFY pgrst, 'reload schema';

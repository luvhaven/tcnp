-- "Is spouse present?" on the senior ministers' access list.
--
-- Yes, No, or not recorded yet (null). It is asked for each programme, so it
-- lives on the programme's row and is not carried to the next programme.
--
-- Nothing else changes. A row with no programme (program_id null, which the
-- table has always allowed) is a person kept on the saved list for a later
-- programme.

ALTER TABLE public.theatre_vips ADD COLUMN IF NOT EXISTS spouse_present boolean;

COMMENT ON COLUMN public.theatre_vips.spouse_present IS
  'Is the spouse present on this programme? null = not recorded yet.';

-- Meeting attendance.
--
-- Meetings are held for a Team, an Oscar (a unit) or everyone (General), in
-- person, online or both. This records who attended, in the hall and online,
-- and lets an organiser see who was expected and did not come.
--
--   * Three new tables, all closed to the API: every read and write goes
--     through the SECURITY DEFINER functions below.
--   * "Absent" is never stored. It is always "expected, and no row".
--   * Nothing here touches an existing table, policy, trigger or function, and
--     nothing is added to any other page's load. The page asks only when it is
--     opened and after the officer's own actions.
--   * Every UPDATE and DELETE carries a WHERE clause (the API's safeupdate
--     guard refuses the others, even inside a function).
--
-- Safe to run more than once.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- ─── 1. Tables ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.meetings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  audience_kind text NOT NULL,
  audience_value text,
  mode text NOT NULL,
  platform text,
  join_url text,
  venue text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  check_in_code text NOT NULL,
  status text NOT NULL DEFAULT 'scheduled',
  notes text,
  created_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  closed_at timestamptz,
  closed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  CONSTRAINT meetings_title_length CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
  CONSTRAINT meetings_audience_kind CHECK (audience_kind IN ('general', 'team', 'oscar')),
  CONSTRAINT meetings_audience_value CHECK (
    (audience_kind = 'general' AND audience_value IS NULL)
    OR (audience_kind = 'team' AND audience_value IN ('strength', 'wisdom', 'swift'))
    OR (audience_kind = 'oscar' AND audience_value ~ '^[a-z0-9_]+$')
  ),
  CONSTRAINT meetings_mode CHECK (mode IN ('in_person', 'online', 'hybrid')),
  CONSTRAINT meetings_platform CHECK (platform IS NULL OR platform IN ('zoom', 'google_meet', 'other')),
  CONSTRAINT meetings_join_url CHECK (join_url IS NULL OR (join_url ~* '^https?://[^[:space:]]+$' AND char_length(join_url) <= 500)),
  CONSTRAINT meetings_time_order CHECK (ends_at > starts_at),
  CONSTRAINT meetings_check_in_code CHECK (check_in_code ~ '^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$'),
  CONSTRAINT meetings_status CHECK (status IN ('scheduled', 'closed', 'cancelled'))
);

CREATE INDEX IF NOT EXISTS idx_meetings_starts_at ON public.meetings(starts_at);

CREATE TABLE IF NOT EXISTS public.meeting_attendance (
  meeting_id uuid NOT NULL REFERENCES public.meetings(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  status text NOT NULL,
  channel text,
  method text NOT NULL,
  checked_in_at timestamptz NOT NULL DEFAULT now(),
  marked_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  note text,
  PRIMARY KEY (meeting_id, user_id),
  -- 'joined' = tapped Join in the app, not yet confirmed by an organiser.
  CONSTRAINT meeting_attendance_status CHECK (status IN ('present', 'late', 'joined', 'excused')),
  CONSTRAINT meeting_attendance_channel CHECK (channel IS NULL OR channel IN ('in_person', 'online')),
  CONSTRAINT meeting_attendance_channel_known CHECK (status = 'excused' OR channel IS NOT NULL),
  CONSTRAINT meeting_attendance_method CHECK (method IN ('code', 'join_link', 'marked'))
);

CREATE INDEX IF NOT EXISTS idx_meeting_attendance_user ON public.meeting_attendance(user_id);

-- Wrong codes per officer per meeting. After five, an organiser must mark them.
CREATE TABLE IF NOT EXISTS public.meeting_code_attempts (
  meeting_id uuid NOT NULL REFERENCES public.meetings(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  attempts integer NOT NULL DEFAULT 0,
  PRIMARY KEY (meeting_id, user_id)
);

ALTER TABLE public.meetings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_attendance ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.meeting_code_attempts ENABLE ROW LEVEL SECURITY;

-- No policies: with row level security on, nothing is readable or writable
-- through the API. The functions below are the only way in.
REVOKE ALL ON public.meetings, public.meeting_attendance, public.meeting_code_attempts FROM PUBLIC, anon, authenticated;

-- ─── 2. Internal helpers (not callable through the API) ─────────────────────
-- The signed-in officer's id, or a refusal when the account is not active.
CREATE OR REPLACE FUNCTION public.meeting_active_caller()
RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me uuid;
BEGIN
  SELECT u.id INTO me
  FROM public.users u
  WHERE u.id = auth.uid()
    AND coalesce(u.is_active, false) = true
    AND u.activation_status = 'active';
  IF me IS NULL THEN
    RAISE EXCEPTION 'Your account is not active, so meetings are not available to you.' USING ERRCODE = '42501';
  END IF;
  RETURN me;
END;
$$;

-- Who may organise: General needs rank 60 or more; a Team needs its head or
-- rank 60; an Oscar needs its head (is_unit_head) or rank 60.
CREATE OR REPLACE FUNCTION public.meeting_can_organise(kind text, audience text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN NOT EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid() AND coalesce(u.is_active, false) = true AND u.activation_status = 'active'
    ) THEN false
    WHEN coalesce(public.current_user_platform_rank(), 0) >= 60 THEN true
    WHEN kind = 'team' THEN EXISTS (
      SELECT 1 FROM public.users u
      WHERE u.id = auth.uid() AND coalesce(u.is_team_head, false) = true AND u.team = audience
    )
    WHEN kind = 'oscar' THEN coalesce(public.is_unit_head(audience), false)
    ELSE false
  END;
$$;

-- Who is expected: General = every active officer; Team = active officers on
-- that team; Oscar = active members of that unit.
CREATE OR REPLACE FUNCTION public.meeting_expected_users(kind text, audience text)
RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.id
  FROM public.users u
  WHERE coalesce(u.is_active, false) = true
    AND u.activation_status = 'active'
    AND (
      kind = 'general'
      OR (kind = 'team' AND u.team = audience)
      OR (kind = 'oscar' AND EXISTS (
        SELECT 1
        FROM public.unit_memberships membership
        JOIN public.units unit_record ON unit_record.id = membership.unit_id
        WHERE membership.user_id = u.id
          AND membership.status = 'active'
          AND unit_record.slug = audience
          AND unit_record.is_active = true
      ))
    );
$$;

CREATE OR REPLACE FUNCTION public.meeting_user_expected(kind text, audience text, target uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    WHERE u.id = target
      AND coalesce(u.is_active, false) = true
      AND u.activation_status = 'active'
      AND (
        kind = 'general'
        OR (kind = 'team' AND u.team = audience)
        OR (kind = 'oscar' AND EXISTS (
          SELECT 1
          FROM public.unit_memberships membership
          JOIN public.units unit_record ON unit_record.id = membership.unit_id
          WHERE membership.user_id = u.id
            AND membership.status = 'active'
            AND unit_record.slug = audience
            AND unit_record.is_active = true
        ))
      )
  );
$$;

-- Six characters from an alphabet without I, O, 0 and 1. 32 symbols, so one
-- random byte maps to one symbol with no bias.
CREATE OR REPLACE FUNCTION public.meeting_new_code()
RETURNS text
LANGUAGE plpgsql VOLATILE
SET search_path = public, pg_temp
AS $$
DECLARE
  alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  -- The first six bytes of a random UUID are all random.
  bytes bytea := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
  code text := '';
BEGIN
  FOR i IN 0..5 LOOP
    code := code || substr(alphabet, (get_byte(bytes, i) % 32) + 1, 1);
  END LOOP;
  RETURN code;
END;
$$;

-- Checks and tidies what an organiser typed. Returns the cleaned values.
CREATE OR REPLACE FUNCTION public.meeting_clean_details(
  title text, mode text, starts_at timestamptz, ends_at timestamptz,
  platform text, join_url text, venue text, notes text
)
RETURNS jsonb
LANGUAGE plpgsql STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  clean_title text := btrim(coalesce(title, ''));
  clean_url text := nullif(btrim(coalesce(join_url, '')), '');
  clean_venue text := nullif(btrim(coalesce(venue, '')), '');
  clean_notes text := nullif(btrim(coalesce(notes, '')), '');
  clean_platform text := nullif(btrim(coalesce(platform, '')), '');
BEGIN
  IF char_length(clean_title) = 0 THEN
    RAISE EXCEPTION 'Give the meeting a title.' USING ERRCODE = '22023';
  END IF;
  IF char_length(clean_title) > 120 THEN
    RAISE EXCEPTION 'Keep the title to 120 characters or fewer.' USING ERRCODE = '22023';
  END IF;
  IF mode IS NULL OR mode NOT IN ('in_person', 'online', 'hybrid') THEN
    RAISE EXCEPTION 'Choose how the meeting is held: in person, online or both.' USING ERRCODE = '22023';
  END IF;
  IF starts_at IS NULL OR ends_at IS NULL THEN
    RAISE EXCEPTION 'Choose when the meeting starts and ends.' USING ERRCODE = '22023';
  END IF;
  IF ends_at <= starts_at THEN
    RAISE EXCEPTION 'The meeting must end after it starts.' USING ERRCODE = '22023';
  END IF;
  IF ends_at - starts_at > interval '24 hours' THEN
    RAISE EXCEPTION 'A meeting cannot last longer than 24 hours.' USING ERRCODE = '22023';
  END IF;
  IF starts_at < now() - interval '60 days' THEN
    RAISE EXCEPTION 'A meeting cannot be recorded more than 60 days after it started.' USING ERRCODE = '22023';
  END IF;

  IF mode = 'in_person' THEN
    clean_platform := NULL;
    clean_url := NULL;
  ELSE
    IF clean_platform IS NULL OR clean_platform NOT IN ('zoom', 'google_meet', 'other') THEN
      RAISE EXCEPTION 'Choose where the online meeting is held: Zoom, Google Meet or another service.' USING ERRCODE = '22023';
    END IF;
    IF clean_url IS NOT NULL AND (clean_url !~* '^https?://[^[:space:]]+$' OR char_length(clean_url) > 500) THEN
      RAISE EXCEPTION 'The meeting link must be a web address that starts with https:// or http://.' USING ERRCODE = '22023';
    END IF;
  END IF;

  IF mode = 'online' THEN
    clean_venue := NULL;
  ELSIF clean_venue IS NULL THEN
    RAISE EXCEPTION 'Say where the meeting is held.' USING ERRCODE = '22023';
  END IF;
  IF char_length(coalesce(clean_venue, '')) > 200 THEN
    RAISE EXCEPTION 'Keep the venue to 200 characters or fewer.' USING ERRCODE = '22023';
  END IF;
  IF char_length(coalesce(clean_notes, '')) > 2000 THEN
    RAISE EXCEPTION 'Keep the notes to 2000 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object('title', clean_title, 'mode', mode, 'platform', clean_platform,
    'join_url', clean_url, 'venue', clean_venue, 'notes', clean_notes);
END;
$$;

-- The meeting row for an organiser action, or a refusal.
CREATE OR REPLACE FUNCTION public.meeting_for_organiser(target_meeting uuid)
RETURNS public.meetings
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  meeting public.meetings;
BEGIN
  PERFORM public.meeting_active_caller();
  SELECT * INTO meeting FROM public.meetings m WHERE m.id = target_meeting;
  -- One answer for "no such meeting" and "not yours", so ids cannot be probed.
  IF meeting.id IS NULL OR NOT public.meeting_can_organise(meeting.audience_kind, meeting.audience_value) THEN
    RAISE EXCEPTION 'Only the organisers of this meeting can do that.' USING ERRCODE = '42501';
  END IF;
  RETURN meeting;
END;
$$;

-- One meeting as the app shows it. The check-in code is never part of this.
CREATE OR REPLACE FUNCTION public.meeting_public_json(meeting public.meetings)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_build_object(
    'id', meeting.id,
    'title', meeting.title,
    'audience_kind', meeting.audience_kind,
    'audience_value', meeting.audience_value,
    'audience_label', CASE WHEN meeting.audience_kind = 'oscar' THEN (
      SELECT unit_record.name FROM public.units unit_record WHERE unit_record.slug = meeting.audience_value
    ) END,
    'mode', meeting.mode,
    'platform', meeting.platform,
    'join_url', meeting.join_url,
    'venue', meeting.venue,
    'starts_at', meeting.starts_at,
    'ends_at', meeting.ends_at,
    'status', meeting.status,
    'notes', meeting.notes,
    'closed_at', meeting.closed_at
  );
$$;

-- Counts for one meeting. 'absent' is "expected and no row": before the
-- register is closed the app reads it as "not yet".
CREATE OR REPLACE FUNCTION public.meeting_counts(meeting public.meetings)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH expected AS (
    SELECT e AS user_id FROM public.meeting_expected_users(meeting.audience_kind, meeting.audience_value) AS e
  ), marked AS (
    SELECT a.user_id, a.status FROM public.meeting_attendance a WHERE a.meeting_id = meeting.id
  )
  SELECT jsonb_build_object(
    'expected', (SELECT count(*) FROM expected),
    'present', (SELECT count(*) FROM marked WHERE status = 'present'),
    'late', (SELECT count(*) FROM marked WHERE status = 'late'),
    'joined', (SELECT count(*) FROM marked WHERE status = 'joined'),
    'excused', (SELECT count(*) FROM marked WHERE status = 'excused'),
    'absent', (SELECT count(*) FROM expected e WHERE NOT EXISTS (SELECT 1 FROM marked r WHERE r.user_id = e.user_id))
  );
$$;

REVOKE ALL ON FUNCTION public.meeting_active_caller() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meeting_can_organise(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meeting_expected_users(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meeting_user_expected(text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meeting_new_code() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meeting_clean_details(text, text, timestamptz, timestamptz, text, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meeting_for_organiser(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meeting_public_json(public.meetings) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.meeting_counts(public.meetings) FROM PUBLIC, anon, authenticated;

-- ─── 3. The register (organisers only) ──────────────────────────────────────
CREATE OR REPLACE FUNCTION public.meeting_register(target_meeting uuid)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  meeting public.meetings := public.meeting_for_organiser(target_meeting);
  officers jsonb;
BEGIN
  WITH expected AS (
    SELECT e AS user_id FROM public.meeting_expected_users(meeting.audience_kind, meeting.audience_value) AS e
  ), marked AS (
    SELECT a.* FROM public.meeting_attendance a WHERE a.meeting_id = meeting.id
  ), people AS (
    SELECT user_id, true AS expected FROM expected
    UNION ALL
    -- Attended, but not on the expected list (a guest, or moved team since).
    SELECT r.user_id, false FROM marked r WHERE NOT EXISTS (SELECT 1 FROM expected e WHERE e.user_id = r.user_id)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
    'user_id', u.id,
    'full_name', u.full_name,
    'team', u.team,
    'oscar', u.oscar,
    'photo_url', u.photo_url,
    'expected', p.expected,
    'attendance', CASE WHEN r.user_id IS NULL THEN NULL ELSE jsonb_build_object(
      'status', r.status, 'channel', r.channel, 'method', r.method,
      'checked_in_at', r.checked_in_at, 'note', r.note) END
  ) ORDER BY lower(coalesce(u.full_name, '')), u.id), '[]'::jsonb)
  INTO officers
  FROM people p
  JOIN public.users u ON u.id = p.user_id
  LEFT JOIN marked r ON r.user_id = p.user_id;

  RETURN jsonb_build_object(
    'meeting', public.meeting_public_json(meeting) || jsonb_build_object('check_in_code', meeting.check_in_code, 'can_organise', true),
    'counts', public.meeting_counts(meeting),
    'officers', officers
  );
END;
$$;

-- ─── 4. Create, change, cancel, close ───────────────────────────────────────
CREATE OR REPLACE FUNCTION public.create_meeting(
  title text,
  audience_kind text,
  audience_value text,
  mode text,
  starts_at timestamptz,
  ends_at timestamptz,
  platform text DEFAULT NULL,
  join_url text DEFAULT NULL,
  venue text DEFAULT NULL,
  notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me uuid := public.meeting_active_caller();
  kind text := create_meeting.audience_kind;
  audience text := nullif(btrim(coalesce(create_meeting.audience_value, '')), '');
  details jsonb;
  created uuid;
BEGIN
  IF kind IS NULL OR kind NOT IN ('general', 'team', 'oscar') THEN
    RAISE EXCEPTION 'Choose who the meeting is for.' USING ERRCODE = '22023';
  END IF;
  IF kind = 'general' THEN
    audience := NULL;
  ELSIF kind = 'team' AND (audience IS NULL OR audience NOT IN ('strength', 'wisdom', 'swift')) THEN
    RAISE EXCEPTION 'Choose which team the meeting is for.' USING ERRCODE = '22023';
  ELSIF kind = 'oscar' AND NOT EXISTS (
    SELECT 1 FROM public.units unit_record WHERE unit_record.slug = audience AND unit_record.is_active = true
  ) THEN
    RAISE EXCEPTION 'Choose which unit the meeting is for.' USING ERRCODE = '22023';
  END IF;
  IF NOT public.meeting_can_organise(kind, audience) THEN
    RAISE EXCEPTION 'You cannot set up a meeting for that group.' USING ERRCODE = '42501';
  END IF;

  details := public.meeting_clean_details(create_meeting.title, create_meeting.mode, create_meeting.starts_at,
    create_meeting.ends_at, create_meeting.platform, create_meeting.join_url, create_meeting.venue, create_meeting.notes);

  INSERT INTO public.meetings (title, audience_kind, audience_value, mode, platform, join_url, venue,
    starts_at, ends_at, check_in_code, notes, created_by)
  VALUES (details->>'title', kind, audience, details->>'mode', details->>'platform', details->>'join_url', details->>'venue',
    create_meeting.starts_at, create_meeting.ends_at, public.meeting_new_code(), details->>'notes', me)
  RETURNING id INTO created;

  RETURN public.meeting_register(created);
END;
$$;

-- Changes the details of a meeting that is still open. Who it is for cannot
-- be changed: cancel it and set up another.
CREATE OR REPLACE FUNCTION public.update_meeting(
  target_meeting uuid,
  title text,
  mode text,
  starts_at timestamptz,
  ends_at timestamptz,
  platform text DEFAULT NULL,
  join_url text DEFAULT NULL,
  venue text DEFAULT NULL,
  notes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  meeting public.meetings := public.meeting_for_organiser(target_meeting);
  details jsonb;
BEGIN
  IF meeting.status <> 'scheduled' THEN
    RAISE EXCEPTION 'This meeting is % and can no longer be changed.', meeting.status USING ERRCODE = '22023';
  END IF;
  details := public.meeting_clean_details(update_meeting.title, update_meeting.mode, update_meeting.starts_at,
    update_meeting.ends_at, update_meeting.platform, update_meeting.join_url, update_meeting.venue, update_meeting.notes);

  UPDATE public.meetings m SET
    title = details->>'title',
    mode = details->>'mode',
    platform = details->>'platform',
    join_url = details->>'join_url',
    venue = details->>'venue',
    notes = details->>'notes',
    starts_at = update_meeting.starts_at,
    ends_at = update_meeting.ends_at
  WHERE m.id = meeting.id;

  RETURN public.meeting_register(meeting.id);
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_meeting(target_meeting uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me uuid := public.meeting_active_caller();
  meeting public.meetings := public.meeting_for_organiser(target_meeting);
BEGIN
  IF meeting.status = 'closed' THEN
    RAISE EXCEPTION 'The register is already closed, so this meeting cannot be cancelled.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.meetings m SET status = 'cancelled', closed_at = now(), closed_by = me
  WHERE m.id = meeting.id AND m.status = 'scheduled';
  RETURN public.meeting_register(meeting.id);
END;
$$;

-- Closing ends check-in. From then on everyone expected without a row counts
-- as absent. Organisers can still correct the register afterwards.
CREATE OR REPLACE FUNCTION public.close_meeting(target_meeting uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me uuid := public.meeting_active_caller();
  meeting public.meetings := public.meeting_for_organiser(target_meeting);
BEGIN
  IF meeting.status = 'cancelled' THEN
    RAISE EXCEPTION 'This meeting was cancelled, so there is no register to close.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.meetings m SET status = 'closed', closed_at = now(), closed_by = me
  WHERE m.id = meeting.id AND m.status = 'scheduled';
  RETURN public.meeting_register(meeting.id);
END;
$$;

-- ─── 5. The officer's list ──────────────────────────────────────────────────
-- One call for the whole page: upcoming meetings and the last 60 days, for
-- meetings the caller is expected at, attended, or can organise. Never the code.
CREATE OR REPLACE FUNCTION public.my_meetings()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me uuid := public.meeting_active_caller();
  senior boolean := coalesce(public.current_user_platform_rank(), 0) >= 60;
  my_team text;
  heads_team boolean;
  member_units text[];
  head_units jsonb;
  head_slugs text[];
  listed jsonb;
BEGIN
  SELECT u.team, coalesce(u.is_team_head, false) INTO my_team, heads_team FROM public.users u WHERE u.id = me;

  SELECT coalesce(array_agg(unit_record.slug), '{}') INTO member_units
  FROM public.unit_memberships membership
  JOIN public.units unit_record ON unit_record.id = membership.unit_id
  WHERE membership.user_id = me AND membership.status = 'active' AND unit_record.is_active = true;

  -- Units this officer may organise for (all of them for rank 60 and above).
  SELECT coalesce(jsonb_agg(jsonb_build_object('slug', unit_record.slug, 'name', unit_record.name) ORDER BY unit_record.name), '[]'::jsonb),
         coalesce(array_agg(unit_record.slug), '{}')
  INTO head_units, head_slugs
  FROM public.units unit_record
  WHERE unit_record.is_active = true AND (senior OR public.is_unit_head(unit_record.slug));

  WITH visible AS (
    SELECT m AS meeting,
      -- coalesce: an officer with no team compares as NULL, which must read as "no".
      coalesce(senior
        OR (m.audience_kind = 'team' AND heads_team AND m.audience_value = my_team)
        OR (m.audience_kind = 'oscar' AND m.audience_value = ANY(head_slugs)), false) AS can_organise,
      coalesce(m.audience_kind = 'general'
        OR (m.audience_kind = 'team' AND m.audience_value = my_team)
        OR (m.audience_kind = 'oscar' AND m.audience_value = ANY(member_units)), false) AS expected,
      a.status AS my_status, a.channel AS my_channel, a.method AS my_method, a.checked_in_at AS my_checked_in_at
    FROM public.meetings m
    LEFT JOIN public.meeting_attendance a ON a.meeting_id = m.id AND a.user_id = me
    WHERE m.starts_at >= now() - interval '60 days'
  )
  SELECT coalesce(jsonb_agg(
    public.meeting_public_json(v.meeting) || jsonb_build_object(
      'can_organise', v.can_organise,
      'expected', v.expected,
      'my_attendance', CASE WHEN v.my_status IS NULL THEN NULL ELSE jsonb_build_object(
        'status', v.my_status, 'channel', v.my_channel, 'method', v.my_method, 'checked_in_at', v.my_checked_in_at) END,
      'counts', CASE WHEN v.can_organise THEN public.meeting_counts(v.meeting) END
    ) ORDER BY (v.meeting).starts_at, (v.meeting).id), '[]'::jsonb)
  INTO listed
  FROM visible v
  WHERE v.can_organise OR v.expected OR v.my_status IS NOT NULL;

  RETURN jsonb_build_object(
    'meetings', listed,
    'organise', jsonb_build_object(
      'general', senior,
      'teams', CASE
        WHEN senior THEN '["strength","wisdom","swift"]'::jsonb
        WHEN heads_team AND my_team IN ('strength', 'wisdom', 'swift') THEN jsonb_build_array(my_team)
        ELSE '[]'::jsonb END,
      'units', head_units
    )
  );
END;
$$;

-- Attended / expected over the last 90 days, for meetings that have ended.
CREATE OR REPLACE FUNCTION public.my_meeting_attendance_summary()
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me uuid := public.meeting_active_caller();
  summary jsonb;
BEGIN
  WITH mine AS (
    SELECT a.status
    FROM public.meetings m
    LEFT JOIN public.meeting_attendance a ON a.meeting_id = m.id AND a.user_id = me
    WHERE m.status <> 'cancelled'
      AND m.starts_at >= now() - interval '90 days'
      AND (m.status = 'closed' OR m.ends_at <= now())
      AND (a.user_id IS NOT NULL OR public.meeting_user_expected(m.audience_kind, m.audience_value, me))
  )
  SELECT jsonb_build_object(
    'days', 90,
    'expected', count(*),
    'attended', count(*) FILTER (WHERE status IN ('present', 'late')),
    'late', count(*) FILTER (WHERE status = 'late'),
    'excused', count(*) FILTER (WHERE status = 'excused'),
    'unconfirmed', count(*) FILTER (WHERE status = 'joined')
  ) INTO summary FROM mine;
  RETURN summary;
END;
$$;

-- ─── 6. Checking in ─────────────────────────────────────────────────────────
-- With the code the organiser reads out. Open from 30 minutes before the start
-- until 60 minutes after the end, while the register is open. A wrong code is
-- an answer, not an error, so the count of wrong codes is kept.
CREATE OR REPLACE FUNCTION public.check_in_to_meeting(target_meeting uuid, code text, attending text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me uuid := public.meeting_active_caller();
  meeting public.meetings;
  existing public.meeting_attendance;
  typed text := upper(regexp_replace(coalesce(code, ''), '[^A-Za-z0-9]', '', 'g'));
  tried integer;
  via text;
  arrived text;
BEGIN
  SELECT * INTO meeting FROM public.meetings m WHERE m.id = target_meeting;
  IF meeting.id IS NULL OR NOT (
    public.meeting_user_expected(meeting.audience_kind, meeting.audience_value, me)
    OR public.meeting_can_organise(meeting.audience_kind, meeting.audience_value)
  ) THEN
    RAISE EXCEPTION 'This meeting is not on your list. Ask the organiser to mark you present.' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO existing FROM public.meeting_attendance a WHERE a.meeting_id = meeting.id AND a.user_id = me;
  IF existing.status IN ('present', 'late') THEN
    RETURN jsonb_build_object('ok', true, 'already', true, 'status', existing.status, 'channel', existing.channel);
  END IF;

  IF meeting.status = 'cancelled' THEN
    RAISE EXCEPTION 'This meeting was cancelled.' USING ERRCODE = '22023';
  ELSIF meeting.status = 'closed' THEN
    RAISE EXCEPTION 'The register is closed. Ask the organiser to mark you present.' USING ERRCODE = '22023';
  ELSIF now() < meeting.starts_at - interval '30 minutes' THEN
    RAISE EXCEPTION 'Check-in opens 30 minutes before the meeting starts.' USING ERRCODE = '22023';
  ELSIF now() > meeting.ends_at + interval '60 minutes' THEN
    RAISE EXCEPTION 'Check-in has ended. Ask the organiser to mark you present.' USING ERRCODE = '22023';
  END IF;

  IF meeting.mode = 'hybrid' THEN
    IF attending IS NULL OR attending NOT IN ('in_person', 'online') THEN
      RAISE EXCEPTION 'Say whether you are in the hall or online.' USING ERRCODE = '22023';
    END IF;
    via := attending;
  ELSE
    via := meeting.mode;
  END IF;

  SELECT c.attempts INTO tried FROM public.meeting_code_attempts c WHERE c.meeting_id = meeting.id AND c.user_id = me;
  IF coalesce(tried, 0) >= 5 THEN
    RAISE EXCEPTION 'Too many wrong codes. Ask the organiser to mark you present.' USING ERRCODE = '42501';
  END IF;

  IF typed <> meeting.check_in_code THEN
    INSERT INTO public.meeting_code_attempts AS c (meeting_id, user_id, attempts)
    VALUES (meeting.id, me, 1)
    ON CONFLICT (meeting_id, user_id) DO UPDATE SET attempts = c.attempts + 1
    RETURNING c.attempts INTO tried;
    RETURN jsonb_build_object('ok', false, 'reason', 'wrong_code', 'attempts_left', greatest(5 - tried, 0));
  END IF;

  arrived := CASE WHEN now() > meeting.starts_at + interval '15 minutes' THEN 'late' ELSE 'present' END;

  INSERT INTO public.meeting_attendance AS a (meeting_id, user_id, status, channel, method, checked_in_at)
  VALUES (meeting.id, me, arrived, via, 'code', now())
  ON CONFLICT (meeting_id, user_id) DO UPDATE
    SET status = EXCLUDED.status, channel = EXCLUDED.channel, method = 'code', marked_by = NULL,
        -- Someone who tapped Join on time and typed the code later was on time.
        checked_in_at = CASE WHEN a.status = 'joined' THEN a.checked_in_at ELSE EXCLUDED.checked_in_at END
    WHERE a.status IN ('joined', 'excused');

  RETURN jsonb_build_object('ok', true, 'already', false, 'status', arrived, 'channel', via);
END;
$$;

-- The Join button. Records "joined" when there is no row yet (or the officer
-- was excused) and never lowers present or late. Outside the check-in window,
-- or once the register is closed, it records nothing.
CREATE OR REPLACE FUNCTION public.record_meeting_join(target_meeting uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me uuid := public.meeting_active_caller();
  meeting public.meetings;
  recorded boolean := false;
  current_status text;
BEGIN
  SELECT * INTO meeting FROM public.meetings m WHERE m.id = target_meeting;
  IF meeting.id IS NULL OR NOT (
    public.meeting_user_expected(meeting.audience_kind, meeting.audience_value, me)
    OR public.meeting_can_organise(meeting.audience_kind, meeting.audience_value)
  ) THEN
    RAISE EXCEPTION 'This meeting is not on your list.' USING ERRCODE = '42501';
  END IF;
  IF meeting.mode = 'in_person' THEN
    RAISE EXCEPTION 'This meeting is held in person only.' USING ERRCODE = '22023';
  END IF;

  IF meeting.status = 'scheduled'
    AND now() >= meeting.starts_at - interval '30 minutes'
    AND now() <= meeting.ends_at + interval '60 minutes'
  THEN
    INSERT INTO public.meeting_attendance AS a (meeting_id, user_id, status, channel, method, checked_in_at)
    VALUES (meeting.id, me, 'joined', 'online', 'join_link', now())
    ON CONFLICT (meeting_id, user_id) DO UPDATE
      SET status = 'joined', channel = 'online', method = 'join_link', marked_by = NULL, checked_in_at = now()
      WHERE a.status = 'excused';
    recorded := FOUND;
  END IF;

  SELECT a.status INTO current_status FROM public.meeting_attendance a WHERE a.meeting_id = meeting.id AND a.user_id = me;
  RETURN jsonb_build_object('recorded', recorded, 'status', current_status, 'join_url', meeting.join_url);
END;
$$;

-- ─── 7. Organiser marking ───────────────────────────────────────────────────
-- mark: 'present', 'late', 'excused' or 'remove'. Works on an open or a closed
-- register, so a mistake can be put right after the meeting.
CREATE OR REPLACE FUNCTION public.mark_meeting_attendance(
  target_meeting uuid,
  target_user uuid,
  mark text,
  attending text DEFAULT NULL,
  note text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me uuid := public.meeting_active_caller();
  meeting public.meetings := public.meeting_for_organiser(target_meeting);
  via text;
  clean_note text := nullif(btrim(coalesce(note, '')), '');
BEGIN
  IF meeting.status = 'cancelled' THEN
    RAISE EXCEPTION 'This meeting was cancelled, so it has no register.' USING ERRCODE = '22023';
  END IF;
  IF mark IS NULL OR mark NOT IN ('present', 'late', 'excused', 'remove') THEN
    RAISE EXCEPTION 'Choose present, late, excused or remove.' USING ERRCODE = '22023';
  END IF;
  IF char_length(coalesce(clean_note, '')) > 300 THEN
    RAISE EXCEPTION 'Keep the note to 300 characters or fewer.' USING ERRCODE = '22023';
  END IF;

  IF mark = 'remove' THEN
    DELETE FROM public.meeting_attendance a WHERE a.meeting_id = meeting.id AND a.user_id = target_user;
    -- A fresh start with the code as well.
    DELETE FROM public.meeting_code_attempts c WHERE c.meeting_id = meeting.id AND c.user_id = target_user;
    RETURN public.meeting_register(meeting.id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = target_user AND coalesce(u.is_active, false) = true AND u.activation_status = 'active'
  ) THEN
    RAISE EXCEPTION 'That officer is not active.' USING ERRCODE = '22023';
  END IF;

  IF mark = 'excused' THEN
    via := NULL;
  ELSIF meeting.mode = 'hybrid' THEN
    IF attending IS NULL OR attending NOT IN ('in_person', 'online') THEN
      RAISE EXCEPTION 'Say whether the officer is in the hall or online.' USING ERRCODE = '22023';
    END IF;
    via := attending;
  ELSE
    via := meeting.mode;
  END IF;

  INSERT INTO public.meeting_attendance AS a (meeting_id, user_id, status, channel, method, checked_in_at, marked_by, note)
  VALUES (meeting.id, target_user, mark, via, 'marked', now(), me, clean_note)
  ON CONFLICT (meeting_id, user_id) DO UPDATE
    SET status = EXCLUDED.status, channel = EXCLUDED.channel, method = 'marked',
        marked_by = EXCLUDED.marked_by, note = coalesce(EXCLUDED.note, a.note);

  RETURN public.meeting_register(meeting.id);
END;
$$;

-- "Confirm everyone who joined online": each 'joined' row becomes present, or
-- late when the Join tap came more than 15 minutes after the start.
CREATE OR REPLACE FUNCTION public.confirm_meeting_joined(target_meeting uuid)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me uuid := public.meeting_active_caller();
  meeting public.meetings := public.meeting_for_organiser(target_meeting);
  confirmed integer;
BEGIN
  IF meeting.status = 'cancelled' THEN
    RAISE EXCEPTION 'This meeting was cancelled, so it has no register.' USING ERRCODE = '22023';
  END IF;
  UPDATE public.meeting_attendance a
  SET status = CASE WHEN a.checked_in_at > meeting.starts_at + interval '15 minutes' THEN 'late' ELSE 'present' END,
      marked_by = me
  WHERE a.meeting_id = meeting.id AND a.status = 'joined';
  GET DIAGNOSTICS confirmed = ROW_COUNT;
  RETURN public.meeting_register(meeting.id) || jsonb_build_object('confirmed', confirmed);
END;
$$;

-- ─── 8. Who may call what ───────────────────────────────────────────────────
REVOKE ALL ON FUNCTION public.meeting_register(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_meeting(text, text, text, text, timestamptz, timestamptz, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_meeting(uuid, text, text, timestamptz, timestamptz, text, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.cancel_meeting(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.close_meeting(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_meetings() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.my_meeting_attendance_summary() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.check_in_to_meeting(uuid, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.record_meeting_join(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.mark_meeting_attendance(uuid, uuid, text, text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.confirm_meeting_joined(uuid) FROM PUBLIC, anon;

GRANT EXECUTE ON FUNCTION public.meeting_register(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_meeting(text, text, text, text, timestamptz, timestamptz, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_meeting(uuid, text, text, timestamptz, timestamptz, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_meeting(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.close_meeting(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_meetings() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_meeting_attendance_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.check_in_to_meeting(uuid, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_meeting_join(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.mark_meeting_attendance(uuid, uuid, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_meeting_joined(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

COMMIT;

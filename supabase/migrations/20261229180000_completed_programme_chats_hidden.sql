-- A completed programme's chats leave the chat page (2026-12-29).
--
-- The programme chat, its Papa rooms and its Music Ministers room were hidden
-- only once the programme was archived. Now they go when it is completed. No
-- message is deleted: set the programme back to Active and its rooms return.
--
-- can_access_chat_room() decides who may open a room, and the unread badges
-- count only rooms it allows, so this also clears a completed programme from
-- the badges (the stored count catches up within 5 minutes). Team and Oscar
-- rooms belong to no programme and are not affected.
--
-- Both functions are restated from 20261229160000 with 'completed' added to
-- the status check. No table, policy or row changes. Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.can_access_chat_room(
  target_program_id uuid DEFAULT NULL,
  target_papa_id uuid DEFAULT NULL,
  target_team text DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  caller_team text;
  platform_admin boolean;
  oscar_lead boolean;
  oscar_slug text;
  music_room boolean := coalesce(target_team = 'music_ministers', false);
  room_choice boolean;
BEGIN
  SELECT u.team INTO caller_team FROM public.users u
  WHERE u.id = auth.uid() AND u.is_active = true AND u.activation_status = 'active';
  IF NOT FOUND THEN RETURN false; END IF;
  platform_admin := public.is_platform_admin();
  oscar_lead := platform_admin OR public.is_oscar_lead(auth.uid());

  IF target_team IS NOT NULL AND NOT music_room THEN
    IF target_program_id IS NOT NULL OR target_papa_id IS NOT NULL THEN RETURN false; END IF;
    IF left(target_team, 6) = 'oscar:' THEN
      oscar_slug := substring(target_team FROM 7);
      RETURN public.is_chat_oscar_unit(oscar_slug)
        AND (oscar_lead OR public.is_unit_member(oscar_slug));
    END IF;
    RETURN target_team IN ('strength', 'wisdom', 'swift')
      AND (oscar_lead OR caller_team = target_team);
  END IF;
  IF target_program_id IS NULL THEN RETURN false; END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.programs p WHERE p.id = target_program_id
      AND lower(trim(coalesce(p.status, ''))) NOT IN ('completed', 'archived')
      AND coalesce((to_jsonb(p)->>'is_archived')::boolean, false) = false
      AND coalesce((to_jsonb(p)->>'is_deleted')::boolean, false) = false
  ) THEN RETURN false; END IF;

  IF music_room THEN
    -- The room exists while the programme has a music minister.
    IF target_papa_id IS NOT NULL OR NOT EXISTS (
      SELECT 1 FROM public.papas p WHERE p.program_id = target_program_id
        AND p.is_music_minister AND coalesce(p.is_deleted, false) = false
    ) THEN RETURN false; END IF;
    IF platform_admin THEN RETURN true; END IF;
    -- An administrator's choice overrides the automatic rule, either way.
    SELECT member.allowed INTO room_choice FROM public.chat_music_room_members member
    WHERE member.program_id = target_program_id AND member.user_id = auth.uid();
    IF FOUND THEN RETURN room_choice; END IF;
    RETURN oscar_lead OR public.is_music_minister_duty_officer(auth.uid(), target_program_id);
  END IF;

  IF target_papa_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.papas p WHERE p.id = target_papa_id
      AND p.program_id = target_program_id AND coalesce(p.is_deleted, false) = false
      AND NOT p.is_music_minister
  ) THEN RETURN false; END IF;

  IF platform_admin THEN RETURN true; END IF;

  -- An executive/admin removal overrides every automatic rule below.
  IF EXISTS (
    SELECT 1 FROM public.chat_room_removals removal
    WHERE removal.user_id = auth.uid()
      AND removal.program_id = target_program_id
      AND removal.papa_id IS NOT DISTINCT FROM target_papa_id
  ) THEN RETURN false; END IF;

  -- Oscar Team Leads and Sub-Team Leads are in every programme and Papa room.
  IF oscar_lead THEN RETURN true; END IF;

  IF target_papa_id IS NULL AND (
    EXISTS (
      SELECT 1 FROM public.current_title_assignments assignment
      WHERE assignment.program_id = target_program_id
        AND assignment.user_id = auth.uid() AND assignment.is_active = true
    ) OR public.is_available_program_duty_officer(auth.uid(), target_program_id)
  ) THEN RETURN true; END IF;

  IF target_papa_id IS NOT NULL AND public.is_papa_duty_officer(auth.uid(), target_papa_id) THEN
    RETURN true;
  END IF;

  RETURN EXISTS (
    SELECT 1 FROM public.chat_room_memberships membership
    WHERE membership.user_id = auth.uid()
      AND membership.program_id = target_program_id
      AND membership.papa_id IS NOT DISTINCT FROM target_papa_id
  );
END;
$$;

-- Nobody is told they were added to a chat they cannot open.
CREATE OR REPLACE FUNCTION public.notify_program_chat_join() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=public,pg_temp AS $$
DECLARE program_name text;
BEGIN
 -- One message covers every programme when an officer is made a sub-lead.
 IF current_setting('tcnp.quiet_programme_joins', true) = 'on' THEN RETURN NEW; END IF;
 IF NEW.program_id IS NULL OR NEW.is_active IS DISTINCT FROM true THEN RETURN NEW; END IF;
 IF TG_OP='UPDATE' THEN IF OLD.program_id IS NOT DISTINCT FROM NEW.program_id AND OLD.user_id=NEW.user_id AND OLD.is_active=true THEN RETURN NEW; END IF; END IF;
 IF NOT EXISTS(SELECT 1 FROM public.users WHERE id=NEW.user_id AND is_active=true AND activation_status='active') THEN RETURN NEW; END IF;
 IF EXISTS(SELECT 1 FROM public.current_title_assignments a WHERE a.user_id=NEW.user_id AND a.program_id=NEW.program_id AND a.id<>NEW.id)
 OR EXISTS(SELECT 1 FROM public.chat_room_memberships WHERE user_id=NEW.user_id AND program_id=NEW.program_id AND papa_id IS NULL) THEN RETURN NEW; END IF;
 SELECT name INTO program_name FROM public.programs p WHERE p.id=NEW.program_id AND lower(coalesce(p.status::text,'')) NOT IN ('completed','archived','cancelled','deleted')
 AND coalesce((to_jsonb(p)->>'is_archived')::boolean,false)=false AND coalesce((to_jsonb(p)->>'is_deleted')::boolean,false)=false;
 IF NOT FOUND THEN RETURN NEW; END IF;
 INSERT INTO public.notifications(user_id,title,message,type,channel,metadata)
 VALUES(NEW.user_id,'Added to Program chat','Your program assignment gives you access to '||program_name||' Program chat.','chat','push',jsonb_build_object('kind','chat_room_join','url','/chat?programId='||NEW.program_id));
 RETURN NEW;
END;
$$;

NOTIFY pgrst, 'reload schema';

COMMIT;

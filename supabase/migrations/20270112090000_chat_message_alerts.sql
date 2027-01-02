-- Alerts for ordinary chat messages (2027-01-12).
--
-- Mentions and replies already reach a phone with TCNP closed. This adds every
-- other message, as one alert per room that is heard once and then only
-- updated, and lets each officer quiet it:
--   room '*' off        mentions and replies only, in every chat;
--   a room off or on    that chat, whatever '*' says.
-- Without a choice an officer is alerted in the chats they belong to. Those who
-- are in every chat by their position (executives, admins, Oscar leads) are not,
-- unless they switch a chat on.
--
-- Nothing is stored per message: no inbox rows, no outbox. The server asks
-- chat_alert_devices() once per message and sends directly.
-- Adds one table and one function; changes nothing that exists. Safe to re-run.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE IF NOT EXISTS public.chat_alert_choices (
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE CASCADE,
  -- As lib/chat-access.ts names a room, or '*' for every chat.
  room text NOT NULL CHECK (room = '*' OR room ~ '^(team|oscar):[a-z_]{1,40}$'
    OR room ~ '^(program|papa|music):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'),
  alerts boolean NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, room),
  -- '*' on is the same as no choice.
  CHECK (room <> '*' OR NOT alerts)
);
COMMENT ON TABLE public.chat_alert_choices IS
  'Which chats alert an officer of ordinary messages with TCNP closed. Mentions and replies always do.';

ALTER TABLE public.chat_alert_choices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_alert_choices FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chat_alert_choices TO authenticated;
GRANT ALL ON public.chat_alert_choices TO service_role;
DROP POLICY IF EXISTS chat_alert_choices_own ON public.chat_alert_choices;
CREATE POLICY chat_alert_choices_own ON public.chat_alert_choices FOR ALL TO authenticated
  USING (user_id = (SELECT auth.uid())) WITH CHECK (user_id = (SELECT auth.uid()));

-- The devices one message goes to. `members` belong to the room; `others` are
-- in it by their position. One value, so the API's row limit cannot cut it.
CREATE OR REPLACE FUNCTION public.chat_alert_devices(target_room text, members uuid[], others uuid[])
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', device.id, 'user_id', device.user_id, 'endpoint', device.endpoint, 'p256dh', device.p256dh, 'auth_key', device.auth_key)), '[]'::jsonb)
  FROM public.device_push_subscriptions device
  JOIN public.users officer ON officer.id = device.user_id AND officer.is_active AND officer.activation_status = 'active'
  LEFT JOIN public.chat_alert_choices here ON here.user_id = device.user_id AND here.room = target_room
  LEFT JOIN public.chat_alert_choices every ON every.user_id = device.user_id AND every.room = '*'
  LEFT JOIN public.platform_controls controls ON true
  WHERE device.user_id = ANY (coalesce(members, '{}') || coalesce(others, '{}'))
    AND coalesce(here.alerts, every.alerts, device.user_id = ANY (coalesce(members, '{}')))
    -- App-wide notifications switched off by the Super Admin.
    AND (coalesce(controls.officer_notifications_enabled, true)
      OR coalesce(controls.officer_notifications_resume_at <= now(), false)
      OR officer.role::text = 'super_admin'
      OR EXISTS (SELECT 1 FROM public.test_participants taking WHERE taking.user_id = device.user_id));
$$;
REVOKE ALL ON FUNCTION public.chat_alert_devices(text, uuid[], uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.chat_alert_devices(text, uuid[], uuid[]) TO service_role;

COMMIT;

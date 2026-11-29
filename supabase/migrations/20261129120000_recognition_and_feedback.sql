-- Recognition and feedback: vendor feedback, department ratings and the
-- end-of-year awards (categories, data-backed nominations, one secret vote
-- per officer per category, never for oneself).
--
-- New tables only; nothing existing is altered, so no live table is locked.
-- Officer activity scores are computed on request from existing records by
-- /api/recognition/activity and need no table.

-- ── Vendor feedback ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.vendor_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  vendor_id uuid NOT NULL REFERENCES public.vendors(id) ON DELETE CASCADE,
  program_id uuid REFERENCES public.programs(id) ON DELETE SET NULL,
  reviewer_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE CASCADE,
  rating integer NOT NULL,
  food_quality integer,
  timeliness integer,
  comment text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vendor_feedback_rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT vendor_feedback_food CHECK (food_quality IS NULL OR food_quality BETWEEN 1 AND 5),
  CONSTRAINT vendor_feedback_timeliness CHECK (timeliness IS NULL OR timeliness BETWEEN 1 AND 5),
  CONSTRAINT vendor_feedback_comment CHECK (comment IS NULL OR length(comment) <= 2000)
);
-- One review per officer per vendor per programme (a general review has no programme).
CREATE UNIQUE INDEX IF NOT EXISTS vendor_feedback_one_per_programme
  ON public.vendor_feedback (vendor_id, reviewer_id, coalesce(program_id, '00000000-0000-0000-0000-000000000000'::uuid));
CREATE INDEX IF NOT EXISTS idx_vendor_feedback_vendor ON public.vendor_feedback (vendor_id);

ALTER TABLE public.vendor_feedback ENABLE ROW LEVEL SECURITY;
-- Comments are read by the reviewer, leadership and the people who manage
-- vendors (the same roles that may write the vendor directory).
DROP POLICY IF EXISTS vendor_feedback_select ON public.vendor_feedback;
CREATE POLICY vendor_feedback_select ON public.vendor_feedback FOR SELECT TO authenticated USING (
  reviewer_id = auth.uid()
  OR public.is_admin()
  OR public.has_any_role(ARRAY['head_noscar_den','noscar_den','head_noscar_nest','november_oscar','welfare_oscar','head_welfare_oscar']::text[])
);
DROP POLICY IF EXISTS vendor_feedback_insert ON public.vendor_feedback;
CREATE POLICY vendor_feedback_insert ON public.vendor_feedback FOR INSERT TO authenticated
  WITH CHECK (reviewer_id = auth.uid() AND public.is_active_member());
DROP POLICY IF EXISTS vendor_feedback_update ON public.vendor_feedback;
CREATE POLICY vendor_feedback_update ON public.vendor_feedback FOR UPDATE TO authenticated
  USING (reviewer_id = auth.uid()) WITH CHECK (reviewer_id = auth.uid() AND public.is_active_member());
DROP POLICY IF EXISTS vendor_feedback_delete ON public.vendor_feedback;
CREATE POLICY vendor_feedback_delete ON public.vendor_feedback FOR DELETE TO authenticated
  USING (reviewer_id = auth.uid() OR public.is_platform_admin());

-- Averages are visible to every officer; individual comments are not.
CREATE OR REPLACE FUNCTION public.vendor_rating_summary()
RETURNS TABLE (vendor_id uuid, ratings bigint, average numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT f.vendor_id, count(*), round(avg(f.rating)::numeric, 2)
  FROM public.vendor_feedback f
  WHERE public.is_active_member()
  GROUP BY f.vendor_id
$$;
REVOKE ALL ON FUNCTION public.vendor_rating_summary() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.vendor_rating_summary() TO authenticated;

-- ── Department (unit) ratings ───────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.unit_ratings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  unit_id uuid NOT NULL REFERENCES public.units(id) ON DELETE CASCADE,
  rater_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE CASCADE,
  year integer NOT NULL DEFAULT extract(year FROM now())::integer,
  rating integer NOT NULL,
  comment text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT unit_ratings_rating CHECK (rating BETWEEN 1 AND 5),
  CONSTRAINT unit_ratings_year CHECK (year BETWEEN 2024 AND 2100),
  CONSTRAINT unit_ratings_comment CHECK (comment IS NULL OR length(comment) <= 2000),
  CONSTRAINT unit_ratings_one_per_year UNIQUE (unit_id, rater_id, year)
);

-- An officer rates other departments, never their own.
CREATE OR REPLACE FUNCTION public.can_rate_unit(target_unit uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT public.is_active_member()
    AND EXISTS (SELECT 1 FROM public.units u WHERE u.id = target_unit AND u.is_active)
    AND NOT EXISTS (
      SELECT 1 FROM public.unit_memberships m
      WHERE m.unit_id = target_unit AND m.user_id = auth.uid() AND m.status = 'active'
    )
$$;
REVOKE ALL ON FUNCTION public.can_rate_unit(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_rate_unit(uuid) TO authenticated;

ALTER TABLE public.unit_ratings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS unit_ratings_select ON public.unit_ratings;
CREATE POLICY unit_ratings_select ON public.unit_ratings FOR SELECT TO authenticated USING (
  rater_id = auth.uid()
  OR public.is_platform_admin()
  OR EXISTS (SELECT 1 FROM public.units u WHERE u.id = unit_ratings.unit_id AND public.can_manage_unit(u.slug))
);
DROP POLICY IF EXISTS unit_ratings_insert ON public.unit_ratings;
CREATE POLICY unit_ratings_insert ON public.unit_ratings FOR INSERT TO authenticated
  WITH CHECK (rater_id = auth.uid() AND public.can_rate_unit(unit_id));
DROP POLICY IF EXISTS unit_ratings_update ON public.unit_ratings;
CREATE POLICY unit_ratings_update ON public.unit_ratings FOR UPDATE TO authenticated
  USING (rater_id = auth.uid()) WITH CHECK (rater_id = auth.uid() AND public.can_rate_unit(unit_id));
DROP POLICY IF EXISTS unit_ratings_delete ON public.unit_ratings;
CREATE POLICY unit_ratings_delete ON public.unit_ratings FOR DELETE TO authenticated
  USING (rater_id = auth.uid());

CREATE OR REPLACE FUNCTION public.unit_rating_summary(target_year integer)
RETURNS TABLE (unit_id uuid, ratings bigint, average numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT r.unit_id, count(*), round(avg(r.rating)::numeric, 2)
  FROM public.unit_ratings r
  WHERE r.year = target_year AND public.is_active_member()
  GROUP BY r.unit_id
$$;
REVOKE ALL ON FUNCTION public.unit_rating_summary(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.unit_rating_summary(integer) TO authenticated;

-- ── End-of-year awards ──────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.award_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  year integer NOT NULL,
  name text NOT NULL,
  description text,
  status text NOT NULL DEFAULT 'nominating',
  winner_user_id uuid,
  created_by uuid DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT award_categories_year CHECK (year BETWEEN 2024 AND 2100),
  CONSTRAINT award_categories_name CHECK (length(btrim(name)) BETWEEN 1 AND 120),
  CONSTRAINT award_categories_status CHECK (status IN ('nominating', 'voting', 'closed')),
  CONSTRAINT award_categories_winner_when_closed CHECK (winner_user_id IS NULL OR status = 'closed'),
  CONSTRAINT award_categories_unique_name UNIQUE (year, name)
);

CREATE TABLE IF NOT EXISTS public.award_nominees (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL REFERENCES public.award_categories(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  reason text,
  -- The activity record the nomination was based on, kept as it stood then.
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  nominated_by uuid DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT award_nominees_reason CHECK (reason IS NULL OR length(reason) <= 2000),
  CONSTRAINT award_nominees_once UNIQUE (category_id, user_id)
);

-- The winner must be one of the category's nominees.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'award_categories_winner_is_nominee') THEN
    ALTER TABLE public.award_categories
      ADD CONSTRAINT award_categories_winner_is_nominee
      FOREIGN KEY (id, winner_user_id) REFERENCES public.award_nominees (category_id, user_id);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.award_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL,
  voter_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.users(id) ON DELETE CASCADE,
  nominee_user_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT award_votes_one_per_category UNIQUE (category_id, voter_id),
  CONSTRAINT award_votes_for_a_nominee FOREIGN KEY (category_id, nominee_user_id)
    REFERENCES public.award_nominees (category_id, user_id) ON DELETE CASCADE,
  -- No nominee can vote for themselves.
  CONSTRAINT award_votes_not_self CHECK (voter_id <> nominee_user_id)
);
CREATE INDEX IF NOT EXISTS idx_award_votes_tally ON public.award_votes (category_id, nominee_user_id);

CREATE OR REPLACE FUNCTION public.award_category_status(target_category uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT status FROM public.award_categories WHERE id = target_category
$$;
REVOKE ALL ON FUNCTION public.award_category_status(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.award_category_status(uuid) TO authenticated;

ALTER TABLE public.award_categories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS award_categories_select ON public.award_categories;
CREATE POLICY award_categories_select ON public.award_categories FOR SELECT TO authenticated USING (public.is_active_member());
DROP POLICY IF EXISTS award_categories_manage ON public.award_categories;
CREATE POLICY award_categories_manage ON public.award_categories FOR ALL TO authenticated
  USING (public.is_platform_admin()) WITH CHECK (public.is_platform_admin());

ALTER TABLE public.award_nominees ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS award_nominees_select ON public.award_nominees;
CREATE POLICY award_nominees_select ON public.award_nominees FOR SELECT TO authenticated USING (public.is_active_member());
-- Nominations open and close with the category's nominating stage.
DROP POLICY IF EXISTS award_nominees_insert ON public.award_nominees;
CREATE POLICY award_nominees_insert ON public.award_nominees FOR INSERT TO authenticated
  WITH CHECK (public.is_platform_admin() AND public.award_category_status(category_id) = 'nominating');
DROP POLICY IF EXISTS award_nominees_update ON public.award_nominees;
CREATE POLICY award_nominees_update ON public.award_nominees FOR UPDATE TO authenticated
  USING (public.is_platform_admin() AND public.award_category_status(category_id) = 'nominating')
  WITH CHECK (public.is_platform_admin() AND public.award_category_status(category_id) = 'nominating');
DROP POLICY IF EXISTS award_nominees_delete ON public.award_nominees;
CREATE POLICY award_nominees_delete ON public.award_nominees FOR DELETE TO authenticated
  USING (public.is_platform_admin() AND public.award_category_status(category_id) = 'nominating');

-- Ballots are secret: an officer sees only their own vote. Votes are cast or
-- changed only while the category is open for voting.
ALTER TABLE public.award_votes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS award_votes_select ON public.award_votes;
CREATE POLICY award_votes_select ON public.award_votes FOR SELECT TO authenticated USING (voter_id = auth.uid());
DROP POLICY IF EXISTS award_votes_insert ON public.award_votes;
CREATE POLICY award_votes_insert ON public.award_votes FOR INSERT TO authenticated
  WITH CHECK (voter_id = auth.uid() AND public.is_active_member() AND public.award_category_status(category_id) = 'voting');
DROP POLICY IF EXISTS award_votes_update ON public.award_votes;
CREATE POLICY award_votes_update ON public.award_votes FOR UPDATE TO authenticated
  USING (voter_id = auth.uid() AND public.award_category_status(category_id) = 'voting')
  WITH CHECK (voter_id = auth.uid() AND public.is_active_member() AND public.award_category_status(category_id) = 'voting');
DROP POLICY IF EXISTS award_votes_delete ON public.award_votes;
CREATE POLICY award_votes_delete ON public.award_votes FOR DELETE TO authenticated
  USING (voter_id = auth.uid() AND public.award_category_status(category_id) = 'voting');

-- Tallies: leadership at any time, everyone once the category is closed.
CREATE OR REPLACE FUNCTION public.award_results(target_category uuid)
RETURNS TABLE (nominee_user_id uuid, votes bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT n.user_id, count(v.id)
  FROM public.award_nominees n
  LEFT JOIN public.award_votes v ON v.category_id = n.category_id AND v.nominee_user_id = n.user_id
  WHERE n.category_id = target_category
    AND public.is_active_member()
    AND (public.is_platform_admin() OR public.award_category_status(target_category) = 'closed')
  GROUP BY n.user_id
  ORDER BY count(v.id) DESC
$$;
REVOKE ALL ON FUNCTION public.award_results(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.award_results(uuid) TO authenticated;

-- How many officers have voted, without revealing how.
CREATE OR REPLACE FUNCTION public.award_turnout(target_category uuid)
RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT CASE WHEN public.is_active_member() THEN (SELECT count(*) FROM public.award_votes WHERE category_id = target_category) END
$$;
REVOKE ALL ON FUNCTION public.award_turnout(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.award_turnout(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';

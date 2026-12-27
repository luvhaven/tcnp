-- Password reset requests are decided by the server routes only.
-- No screen writes this table directly. Reading it is unchanged.
-- Applied to live on 2026-12-27.
BEGIN;
SET LOCAL lock_timeout = '3s';
DROP POLICY IF EXISTS "Admins can update password reset requests" ON public.password_reset_requests;
REVOKE UPDATE ON public.password_reset_requests FROM authenticated, anon;
COMMIT;

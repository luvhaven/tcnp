-- Accounts made by an early version of sign-up hold a generated code in
-- users.oscar ('OSCAR-<initials>-COMMAND', 'OSCAR-<initials>-TANGO-OSCAR')
-- where everyone else has the unit's name, and every screen showed the code.
--
-- Only rows whose role already names the same unit are changed, so each
-- officer keeps exactly the unit membership they have. Sets oscar alone: the
-- triggers for team, activation and location do not run. Safe to run again.
UPDATE public.users
SET oscar = CASE WHEN role::text = 'command' THEN 'Command' ELSE 'Tango Oscar' END
WHERE (role::text = 'command' AND oscar ~* '^oscar-[^-]+-command$')
   OR (role::text = 'tango_oscar' AND oscar ~* '^oscar-[^-]+-tango[-_]oscar$');

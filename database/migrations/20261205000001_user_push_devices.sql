-- Follow-up reminders for field staff: each person's phones/browsers that may
-- receive push notifications. (approver_devices holds one phone per company,
-- for document approvals only, so it cannot be reused for this.)
-- Rows are written only through register_my_push_device(); the daily reminder
-- job reads them with the service role.

CREATE TABLE IF NOT EXISTS public.user_push_devices (
  token text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  platform text NOT NULL DEFAULT 'web' CHECK (platform IN ('web', 'android', 'ios')),
  label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_push_devices_user_idx ON public.user_push_devices (user_id);

ALTER TABLE public.user_push_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_push_devices FROM anon, authenticated;
GRANT SELECT, DELETE ON public.user_push_devices TO authenticated;

DROP POLICY IF EXISTS user_push_devices_own_select ON public.user_push_devices;
CREATE POLICY user_push_devices_own_select ON public.user_push_devices
  FOR SELECT TO authenticated USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS user_push_devices_own_delete ON public.user_push_devices;
CREATE POLICY user_push_devices_own_delete ON public.user_push_devices
  FOR DELETE TO authenticated USING (user_id = (SELECT auth.uid()));

-- Register (or move) a device to the signed-in user. A token belongs to one
-- phone/browser, so a shared phone follows whoever registered it last.
CREATE OR REPLACE FUNCTION public.register_my_push_device(p_token text, p_platform text DEFAULT 'web', p_label text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'Sign in to turn on reminders'; END IF;
  IF p_token IS NULL OR length(p_token) < 20 OR length(p_token) > 4096 THEN RAISE EXCEPTION 'Invalid device token'; END IF;
  IF p_platform NOT IN ('web', 'android', 'ios') THEN RAISE EXCEPTION 'Invalid platform'; END IF;
  INSERT INTO public.user_push_devices (token, user_id, platform, label)
  VALUES (p_token, auth.uid(), p_platform, left(p_label, 120))
  ON CONFLICT (token) DO UPDATE
    SET user_id = auth.uid(), platform = excluded.platform, label = excluded.label, last_seen_at = now();
END $$;

REVOKE ALL ON FUNCTION public.register_my_push_device(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.register_my_push_device(text, text, text) TO authenticated;

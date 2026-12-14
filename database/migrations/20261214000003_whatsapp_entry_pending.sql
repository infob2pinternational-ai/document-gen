-- WhatsApp follow-ups are independent of unread counts and Daily Entry records.
BEGIN;

CREATE TABLE public.whatsapp_call_state (
  conversation_id uuid PRIMARY KEY REFERENCES public.whatsapp_conversations(id) ON DELETE CASCADE,
  outcome text NOT NULL CHECK (outcome IN ('busy','not_reachable','no_answer','callback','not_required','restore')),
  actor_email text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  callback_at timestamptz,
  dismissed_through timestamptz,
  CHECK ((outcome = 'callback') = (callback_at IS NOT NULL))
);
ALTER TABLE public.whatsapp_call_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.whatsapp_call_state FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.whatsapp_call_state TO authenticated;
CREATE POLICY whatsapp_call_read ON public.whatsapp_call_state FOR SELECT TO authenticated
USING (
  (SELECT public.current_app_role()) IN ('owner','admin','staff')
  AND conversation_id IN (SELECT id FROM public.whatsapp_conversations)
);

-- Serialize updates per chat. A stale screen cannot dismiss an unseen message
-- or overwrite a teammate's newer reminder. Identity comes from the session.
CREATE FUNCTION public.record_whatsapp_call(
  p_conversation uuid, p_outcome text, p_callback_at timestamptz,
  p_last_customer_at timestamptz, p_previous_at timestamptz
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  company uuid;
  actor text;
  last_inbound timestamptz;
  previous_at timestamptz;
BEGIN
  IF auth.uid() IS NULL OR coalesce(public.current_app_role(),'') NOT IN ('owner','admin','staff') THEN
    RAISE insufficient_privilege;
  END IF;
  SELECT c.company_id INTO company FROM public.whatsapp_conversations c
  WHERE c.id = p_conversation AND c.lead_id IS NULL AND public.can_access_company(c.company_id)
  FOR UPDATE;
  IF company IS NULL THEN RAISE insufficient_privilege; END IF;
  SELECT email INTO actor FROM auth.users WHERE id = auth.uid();
  IF p_outcome IS NULL OR p_outcome NOT IN ('busy','not_reachable','no_answer','callback','not_required','restore')
     OR (p_outcome = 'callback') <> (p_callback_at IS NOT NULL)
     OR p_callback_at <= now() OR NOT isfinite(p_callback_at) THEN
    RAISE invalid_parameter_value;
  END IF;
  SELECT max(coalesce(m.created_at,m.timestamp)) INTO last_inbound
  FROM public.whatsapp_messages m
  WHERE m.conversation_id = p_conversation AND m.company_id = company AND m.sender_type = 'customer';
  SELECT s.recorded_at INTO previous_at FROM public.whatsapp_call_state s
  WHERE s.conversation_id = p_conversation;
  IF last_inbound IS NULL OR last_inbound IS DISTINCT FROM p_last_customer_at
     OR previous_at IS DISTINCT FROM p_previous_at THEN
    RAISE EXCEPTION 'Chat changed. Refresh and try again.' USING ERRCODE = 'PT409';
  END IF;
  INSERT INTO public.whatsapp_call_state AS state
    (conversation_id, outcome, actor_email, recorded_at, callback_at, dismissed_through)
  VALUES (p_conversation, p_outcome, actor, clock_timestamp(), p_callback_at,
          CASE WHEN p_outcome = 'not_required' THEN last_inbound END)
  ON CONFLICT (conversation_id) DO UPDATE SET
    outcome = excluded.outcome, actor_email = excluded.actor_email,
    recorded_at = excluded.recorded_at, callback_at = excluded.callback_at,
    dismissed_through = CASE WHEN p_outcome IN ('not_required','restore')
                             THEN excluded.dismissed_through ELSE state.dismissed_through END;
END;
$$;
REVOKE ALL ON FUNCTION public.record_whatsapp_call FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_whatsapp_call TO authenticated;

-- The shared inbox spans profiles. Honour the caller's RLS on every source.
-- Match either phone exactly after removing formatting and the Indian +91 prefix.
CREATE VIEW public.whatsapp_entry_inbox WITH (security_invoker = true) AS
WITH phones AS (
  SELECT regexp_replace(regexp_replace(p.phone, '[^0-9]', '', 'g'), '^91([0-9]{10})$', '\1') AS digits,
         e.entry_date, e.call_status, e.created_at, e.id
  FROM public.telecalling_entries e
  CROSS JOIN LATERAL (VALUES (e.phone), (e.other_phone)) p(phone)
  WHERE p.phone IS NOT NULL
), entries AS (
  SELECT DISTINCT ON (digits) digits, entry_date, call_status
  FROM phones WHERE length(digits) >= 6
  ORDER BY digits, entry_date DESC, created_at DESC, id
), inbound AS (
  SELECT m.conversation_id, m.company_id,
         max(coalesce(m.created_at,m.timestamp)) AS last_customer_at,
         min(coalesce(m.created_at,m.timestamp)) FILTER (
           WHERE s.dismissed_through IS NULL OR coalesce(m.created_at,m.timestamp) > s.dismissed_through
         ) AS pending_since
  FROM public.whatsapp_messages m
  LEFT JOIN public.whatsapp_call_state s ON s.conversation_id = m.conversation_id
  WHERE m.sender_type = 'customer'
  GROUP BY m.conversation_id, m.company_id
)
SELECT c.*, e.entry_date AS daily_entry_date, e.call_status AS daily_entry_status,
       i.last_customer_at,
       CASE WHEN c.lead_id IS NULL AND e.entry_date IS NULL THEN i.pending_since END AS pending_since,
       CASE WHEN s.outcome <> 'restore' AND (s.outcome <> 'not_required' OR i.pending_since IS NULL)
            THEN s.outcome END AS call_result,
       s.actor_email AS call_actor, s.recorded_at AS call_at, s.callback_at
FROM public.whatsapp_conversations c
LEFT JOIN entries e ON e.digits =
  regexp_replace(regexp_replace(c.phone, '[^0-9]', '', 'g'), '^91([0-9]{10})$', '\1')
LEFT JOIN inbound i ON i.conversation_id = c.id AND i.company_id = c.company_id
LEFT JOIN public.whatsapp_call_state s ON s.conversation_id = c.id
WHERE (SELECT public.current_app_role()) IN ('owner','admin','staff');
REVOKE ALL ON public.whatsapp_entry_inbox FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.whatsapp_entry_inbox TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;

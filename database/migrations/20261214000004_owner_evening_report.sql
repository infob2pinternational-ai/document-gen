-- The 20:00 IST job runs as the database administrator. No browser or
-- authenticated staff session can generate a send ticket or read the snapshot.
BEGIN;
CREATE SCHEMA owner_evening;
REVOKE ALL ON SCHEMA owner_evening FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE owner_evening.requests (
  ticket uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_date date NOT NULL,
  preview boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  request_id bigint
);
ALTER TABLE owner_evening.requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON owner_evening.requests FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION owner_evening.snapshot() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
WITH bounds AS (
  SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS day,
         date_trunc('day', now(), 'Asia/Kolkata') AS start_at
), staff AS (
  SELECT u.id, lower(u.email) AS email, m.role
  FROM auth.users u JOIN public.app_members m ON m.user_id = u.id
  WHERE m.active AND u.deleted_at IS NULL AND u.email_confirmed_at IS NOT NULL
    AND (u.banned_until IS NULL OR u.banned_until <= now())
    AND ((m.role = 'sales' AND lower(u.email) = 'arundasb2pinternational@gmail.com'
          AND EXISTS (SELECT FROM public.field_sales_members f WHERE f.user_id=u.id AND f.active))
      OR (m.role = 'staff' AND lower(u.email) = 'sivasatheesan33@gmail.com'))
), arun AS (SELECT * FROM staff WHERE role='sales'),
shiva AS (SELECT * FROM staff WHERE role='staff'),
calls AS (
  SELECT e.company_name, e.feedback, e.call_status, e.created_at,
         coalesce(e.feedback,'') ~* '\m(busy|switched off|not reachable|no (answer|respond|response)|call (back|tom+or+ow))\M' AS retry
  FROM public.telecalling_entries e JOIN shiva s
    ON e.created_by=s.id OR (e.created_by IS NULL AND lower(e.created_by_email)=s.email)
  CROSS JOIN bounds b WHERE e.created_at BETWEEN b.start_at AND now()
), docs AS (
  SELECT d.*, lower(d.created_by_email)=s.email AND d.created_at BETWEEN b.start_at AND now() AS made,
         lower(d.whatsapp_sent_by_email)=s.email AND d.whatsapp_sent_at BETWEEN b.start_at AND now() AS sent,
         d.document_type IN ('quotation','comparison_quotation') AS quote
  FROM public.documents d CROSS JOIN shiva s CROSS JOIN bounds b
  WHERE (lower(d.created_by_email)=s.email AND d.created_at BETWEEN b.start_at AND now())
     OR (lower(d.whatsapp_sent_by_email)=s.email AND d.whatsapp_sent_at BETWEEN b.start_at AND now())
), highlights AS (
  SELECT left(company_name,45) AS customer, left(feedback,100) AS note, created_at
  FROM calls WHERE feedback ~* '\m(meet|meeting|appointment|call back|call tom+or+ow|visit|urgent)\M'
     OR call_status IN ('Appointment Confirmed','Call Back')
  ORDER BY created_at DESC LIMIT 2
),
-- Same phone normalization, dismissal boundary and exclusions as the shared
-- WhatsApp inbox. This database job has no interactive user's JWT.
phones AS (
  SELECT regexp_replace(regexp_replace(p.phone,'[^0-9]','','g'),'^91([0-9]{10})$','\1') AS digits,
         max(e.entry_date) AS entry_date
  FROM public.telecalling_entries e CROSS JOIN LATERAL (VALUES (e.phone),(e.other_phone)) p(phone)
  WHERE p.phone IS NOT NULL GROUP BY 1
), inbound AS (
  SELECT c.id, c.unread_count, c.lead_id, p.entry_date,
         count(*) FILTER (WHERE coalesce(m.created_at,m.timestamp)>=b.start_at) AS messages,
         min(coalesce(m.created_at,m.timestamp)) FILTER (
           WHERE s.dismissed_through IS NULL OR coalesce(m.created_at,m.timestamp)>s.dismissed_through
         ) AS since
  FROM public.whatsapp_conversations c
  JOIN public.whatsapp_messages m ON m.conversation_id=c.id AND m.company_id=c.company_id
  LEFT JOIN public.whatsapp_call_state s ON s.conversation_id=c.id
  LEFT JOIN phones p ON length(p.digits)>=6 AND p.digits=
    regexp_replace(regexp_replace(c.phone,'[^0-9]','','g'),'^91([0-9]{10})$','\1')
  CROSS JOIN bounds b
  WHERE m.sender_type='customer' AND coalesce(m.created_at,m.timestamp)<=now()
    AND c.customer_name<>'' AND c.customer_name NOT ILIKE '%company owner%'
    AND c.customer_name NOT ILIKE '%reports%' AND c.phone NOT LIKE '%8589909034%'
    AND coalesce(c.last_message,'') NOT LIKE '%CRM FOLLOW-UPS COMPLETED%'
  GROUP BY c.id, p.entry_date
), inbox AS (
  SELECT *, lead_id IS NULL AND entry_date IS NULL AND since IS NOT NULL AS pending FROM inbound
)
SELECT jsonb_build_object(
  'day', b.day,
  'arun', CASE WHEN EXISTS (SELECT FROM arun) THEN (
    SELECT jsonb_build_object(
      'today',count(*) FILTER (WHERE v.created_at BETWEEN b.start_at AND now()),
      'total',count(*), 'approved',count(*) FILTER (WHERE v.status='approved'),
      'pending',count(*) FILTER (WHERE v.status='submitted'),
      'earlier',count(*) FILTER (WHERE v.follow_up_date<b.day),
      'last',(max(v.created_at) AT TIME ZONE 'Asia/Kolkata')::date,
      'actions',(SELECT count(*) FROM public.field_visit_events e JOIN arun a ON a.id=e.actor_id
                 WHERE e.created_at BETWEEN b.start_at AND now()))
    FROM public.field_visits v JOIN arun a ON v.salesperson_id=a.id
  ) END,
  'shiva', CASE WHEN EXISTS (SELECT FROM shiva) THEN (
    SELECT jsonb_build_object(
      'entries', count(*), 'interested', count(*) FILTER (WHERE call_status='Interested / Details Shared'),
      'connected',count(*) FILTER (WHERE call_status='Connected'),
      'review',count(*) FILTER (WHERE call_status='Interested / Details Shared' AND retry),
      'leads',(SELECT count(*) FROM public.leads l JOIN shiva s ON lower(l.assigned_telecaller_email)=s.email
               WHERE l.created_at BETWEEN b.start_at AND now()),
      'completed',(SELECT count(*) FROM public.follow_ups f JOIN shiva s ON lower(f.assigned_staff_email)=s.email
                   WHERE f.completed_at BETWEEN b.start_at AND now()),
      'overdue',(SELECT count(*) FROM public.follow_ups f JOIN shiva s ON lower(f.assigned_staff_email)=s.email
                 WHERE lower(f.status)='pending' AND f.follow_up_date<b.day),
      'quotes',(SELECT count(*) FROM docs WHERE made AND quote),
      'quoteValue',(SELECT coalesce(sum(total),0) FROM docs WHERE made AND quote),
      'invoices',(SELECT count(*) FROM docs WHERE made AND document_type IN ('invoice','non_tax_invoice')),
      'invoiceValue',(SELECT coalesce(sum(total),0) FROM docs WHERE made AND document_type IN ('invoice','non_tax_invoice')),
      'sent',(SELECT count(*) FROM docs WHERE sent),
      'updates',coalesce((SELECT jsonb_agg(jsonb_build_array(customer,note) ORDER BY created_at) FROM highlights),'[]'::jsonb),
      'unsent',(SELECT jsonb_build_array(left(customer_name,45),total) FROM docs
                WHERE made AND quote AND lower(status)='approved' AND whatsapp_sent_at IS NULL
                ORDER BY created_at DESC LIMIT 1))
    FROM calls
  ) END,
  'whatsapp',(SELECT jsonb_build_object(
    'messages',coalesce(sum(messages),0), 'chats',count(*) FILTER (WHERE messages>0),
    'entered',count(*) FILTER (WHERE messages>0 AND entry_date=b.day),
    'activePending',count(*) FILTER (WHERE messages>0 AND pending),
    'activeRead',count(*) FILTER (WHERE messages>0 AND pending AND unread_count=0),
    'pending',count(*) FILTER (WHERE pending),
    'old',count(*) FILTER (WHERE pending AND since<=now()-interval '24 hours'),
    'read',count(*) FILTER (WHERE pending AND unread_count=0)) FROM inbox)
) FROM bounds b
$$;
REVOKE ALL ON FUNCTION owner_evening.snapshot() FROM PUBLIC, anon, authenticated, service_role;

-- Fixed HTTPS destination. Only a short-lived ticket crosses the queue.
-- The existing automation supplies the IST date and explicitly selects live mode.
CREATE FUNCTION owner_evening.request_report(p_day date, p_preview boolean DEFAULT true)
RETURNS bigint LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  local_now timestamp := now() AT TIME ZONE 'Asia/Kolkata';
  token uuid;
  req bigint;
BEGIN
  IF p_day IS DISTINCT FROM local_now::date OR p_preview IS NULL
     OR (NOT p_preview AND local_now::time < time '20:00') THEN
    RAISE EXCEPTION 'Not due for this India report date';
  END IF;
  INSERT INTO owner_evening.requests(report_date,preview)
    VALUES (p_day,p_preview) RETURNING ticket INTO token;
  SELECT net.http_post(
    url := 'https://one.b2pinternational.com/api/owner-evening-report',
    headers := '{"Content-Type":"application/json"}'::jsonb,
    body := jsonb_build_object('ticket',token),
    timeout_milliseconds := 30000
  ) INTO req;
  UPDATE owner_evening.requests SET request_id=req WHERE ticket=token;
  RETURN req;
END;
$$;
REVOKE ALL ON FUNCTION owner_evening.request_report FROM PUBLIC, anon, authenticated, service_role;

-- Only the CRM server may redeem a ticket. Both the preview flag and the
-- destination are determined here, never by the HTTP caller.
CREATE FUNCTION public.take_owner_evening_report(p_ticket uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  job owner_evening.requests%ROWTYPE;
  payload jsonb;
  dispatch_id text;
  owner_phone CONSTANT text := '918589909034';
BEGIN
  UPDATE owner_evening.requests SET claimed_at=now()
    WHERE ticket=p_ticket AND claimed_at IS NULL AND created_at>now()-interval '5 minutes'
      AND report_date=(now() AT TIME ZONE 'Asia/Kolkata')::date
    RETURNING * INTO job;
  IF NOT FOUND THEN RETURN NULL; END IF;
  payload := owner_evening.snapshot();
  IF NOT job.preview THEN
    dispatch_id := 'arun_shiva_' || to_char(job.report_date,'YYYY-MM-DD');
    INSERT INTO public.owner_report_dispatches
      (id,report_type,staff_email,report_date,recipient,status,summary)
    VALUES (dispatch_id,'arun_shiva','arundasb2pinternational@gmail.com,sivasatheesan33@gmail.com',
            job.report_date,owner_phone,'in_progress',payload)
    ON CONFLICT (id) DO NOTHING;
    IF NOT FOUND THEN RETURN jsonb_build_object('duplicate',true); END IF;
  END IF;
  RETURN jsonb_build_object('id',dispatch_id,'preview',job.preview,'recipient',owner_phone,'report',payload);
END;
$$;
REVOKE ALL ON FUNCTION public.take_owner_evening_report FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.take_owner_evening_report TO service_role;

-- Delivery callbacks may precede the HTTP response. Reconcile them by provider
-- message ID when the scheduler checks, without exposing any unrelated messages.
CREATE FUNCTION owner_evening.receipt(p_day date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT jsonb_build_object(
    'state',d.status, 'error',d.error, 'report',d.summary,
    'receipt',(
      SELECT lower(w.payload->'data'->>'status')
      FROM public.whatsapp_webhooks_log w
      WHERE w.created_at >= d.created_at - interval '1 minute'
        AND w.payload->>'event'='status'
        AND w.payload->'data'->>'messageId'=d.message_ids->>0
      ORDER BY CASE lower(w.payload->'data'->>'status')
        WHEN 'read' THEN 1 WHEN 'delivered' THEN 2 WHEN 'failed' THEN 3 ELSE 4 END, w.created_at DESC
      LIMIT 1
    )
  ) FROM public.owner_report_dispatches d
  WHERE d.report_type='arun_shiva' AND d.report_date=p_day
    AND d.id='arun_shiva_' || to_char(p_day,'YYYY-MM-DD')
$$;
REVOKE ALL ON FUNCTION owner_evening.receipt FROM PUBLIC, anon, authenticated, service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;

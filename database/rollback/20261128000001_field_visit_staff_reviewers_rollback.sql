-- =====================================================================
-- ROLLBACK for 20261128000001_field_visit_staff_reviewers.sql
-- Restores Owner/IT Admin-only field visit review and removes the reviewer list.
-- Reviews already made by a staff reviewer stay in field_visits / field_visit_events
-- (append-only history); only the ability to make new ones is removed.
-- =====================================================================
BEGIN;

DO $$
DECLARE obj text[];
BEGIN
  FOREACH obj SLICE 1 IN ARRAY ARRAY[
    ['function', 'field_sales_internal.can_review(uuid)'],
    ['function', 'public.review_field_visit(uuid,text,text)'],
    ['function', 'field_sales_internal.is_field_visit_reviewer()'],
    ['function', 'public.can_review_field_visits()'],
    ['table',    'public.field_visit_reviewers']
  ] LOOP
    PERFORM b2p_migration_internal.assert_unmodified(obj[1], obj[2]);
  END LOOP;
END $$;

-- can_review exactly as created by 20261110000002_field_sales_data_collection.sql.
CREATE OR REPLACE FUNCTION field_sales_internal.can_review(p_company_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(public.current_app_role() IN ('owner','admin'), false)
     AND public.can_access_company(p_company_id)
$$;

-- review_field_visit exactly as in 20261112000001_field_visit_daily_calling_handoff.sql.
CREATE OR REPLACE FUNCTION public.review_field_visit(p_visit_id uuid, p_action text, p_note text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid    uuid := auth.uid();
  v_role   text;
  v_email  text;
  v        public.field_visits%ROWTYPE;
  v_target text;
  v_event  text;
  v_note   text := nullif(btrim(coalesce(p_note, '')), '');
  v_entry_id uuid;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sign in to continue' USING ERRCODE = '42501'; END IF;
  v_role := public.current_app_role();
  IF v_role IS NULL OR v_role NOT IN ('owner', 'admin') THEN
    RAISE EXCEPTION 'Only the owner or an admin can review field visits' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v FROM public.field_visits WHERE id = p_visit_id FOR UPDATE;
  IF NOT FOUND OR NOT field_sales_internal.can_review(v.company_id) THEN
    RAISE EXCEPTION 'Field visit not found' USING ERRCODE = '42501';
  END IF;

  CASE p_action
    WHEN 'approve'            THEN v_target := 'approved';         v_event := 'approved';
    WHEN 'reject'             THEN v_target := 'rejected';         v_event := 'rejected';
    WHEN 'request_correction' THEN v_target := 'needs_correction'; v_event := 'correction_requested';
    ELSE RAISE EXCEPTION 'Unknown review action';
  END CASE;

  IF v.status = v_target THEN
    RETURN jsonb_build_object('result', 'unchanged', 'visit', to_jsonb(v));        -- safe retry
  END IF;
  IF v.status = 'converted' THEN RAISE EXCEPTION 'A converted field visit can no longer be reviewed'; END IF;
  IF v.status = 'rejected' THEN RAISE EXCEPTION 'A rejected field visit is closed'; END IF;
  IF v_target = 'approved' AND v.status <> 'submitted' THEN
    RAISE EXCEPTION 'Only a submitted field visit can be approved';
  END IF;
  IF v_target IN ('rejected', 'needs_correction') AND v_note IS NULL THEN
    RAISE EXCEPTION 'A note is required when rejecting or requesting a correction';
  END IF;
  IF char_length(coalesce(v_note, '')) > 1000 THEN RAISE EXCEPTION 'The review note is too long'; END IF;

  SELECT u.email INTO v_email FROM auth.users u WHERE u.id = v_uid;

  INSERT INTO public.field_visit_events (visit_id, company_id, action, from_status, to_status, actor_id, actor_email,
    actor_role, self_review, note)
  VALUES (v.id, v.company_id, v_event, v.status, v_target, v_uid, coalesce(v_email, ''), v_role,
    v.salesperson_id IS NOT DISTINCT FROM v_uid, v_note);

  UPDATE public.field_visits SET status = v_target, review_note = v_note, reviewed_by = v_uid,
    reviewed_by_email = v_email, reviewed_at = now(), updated_at = now()
  WHERE id = v.id RETURNING * INTO v;

  IF v_target = 'approved' THEN
    -- Hand the visit to Daily Calling. Idempotent on field_visit_id: a retry
    -- or a second concurrent approval (blocked above by v.status = v_target
    -- once the first commits, and by the FOR UPDATE lock meanwhile) inserts
    -- nothing further. No lead is created here, and nothing below calls
    -- convert_field_visit_to_lead.
    INSERT INTO public.telecalling_entries (
      company_id, entry_date, company_name, contact_person, phone, location, email,
      call_status, field_visit_id, website, estimated_budget, requirements, requirement_other,
      visit_remarks, visit_date, salesperson_email, created_by, created_by_email
    )
    VALUES (
      v.company_id, (now() AT TIME ZONE 'Asia/Kolkata')::date, v.business_name, v.contact_person, v.phone, v.location, NULL,
      'Not Called Yet', v.id, NULL, v.estimated_budget, v.requirements, v.requirement_other,
      v.remarks, (v.created_at AT TIME ZONE 'Asia/Kolkata')::date, v.salesperson_email, v_uid, v_email
    )
    ON CONFLICT (field_visit_id) WHERE field_visit_id IS NOT NULL DO NOTHING
    RETURNING id INTO v_entry_id;

    IF v_entry_id IS NULL THEN
      SELECT id INTO v_entry_id FROM public.telecalling_entries WHERE field_visit_id = v.id;
    END IF;
    -- field_visit_events is append-only (see audit_guard): the telecalling_entry_id is
    -- returned below instead of being written onto the 'approved' event afterward.
  END IF;

  RETURN jsonb_build_object('result', v_event, 'visit', to_jsonb(v), 'telecalling_entry_id', v_entry_id);
END $$;

DROP FUNCTION IF EXISTS public.can_review_field_visits();
DROP FUNCTION IF EXISTS field_sales_internal.is_field_visit_reviewer();
DROP TABLE IF EXISTS public.field_visit_reviewers;

REVOKE ALL ON FUNCTION field_sales_internal.can_review(uuid), public.review_field_visit(uuid, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION field_sales_internal.can_review(uuid), public.review_field_visit(uuid, text, text) TO authenticated;

DELETE FROM b2p_migration_internal.object_registry
 WHERE (kind, ident) IN (('function', 'public.can_review_field_visits()'), ('function', 'field_sales_internal.is_field_visit_reviewer()'), ('table', 'public.field_visit_reviewers'));
DO $$
BEGIN
  PERFORM b2p_migration_internal.record_object('field_sales', 'function', 'field_sales_internal.can_review(uuid)');
  PERFORM b2p_migration_internal.record_object('field_visit_daily_calling_handoff', 'function', 'public.review_field_visit(uuid,text,text)');
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

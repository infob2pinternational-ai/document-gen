-- =====================================================================
-- Field Sales: named office staff can review field visits.
-- Target: Supabase project rqovkmjsdwzggebvwvdk.
--
-- Until now only Owner and IT Admin ("owner" / "admin") could see, approve
-- or reject field visits. This adds an explicit reviewer list so a chosen
-- Office Telecalling ("staff") account can do the same review work without
-- being made IT Admin (which would also open the Attendance dashboard,
-- document deletion and the other admin screens).
--
-- A field visit reviewer can, for the companies they already belong to:
--   * see field visits and their history        (field_visits_read policy)
--   * approve / reject / request a correction   (review_field_visit) - an
--     approval hands the visit to Daily Calling, exactly as for the owner
--   * list who a lead could be assigned to      (field_visit_assignees)
-- and still can NOT: convert a visit into a lead (convert_field_visit_to_lead
-- keeps its own owner/admin check), see Attendance, or anything else Admin has.
--
-- Only an active "staff" account can be a reviewer: a "sales" (Field Sales)
-- account listed here gets nothing. The list is editable only by the database
-- administrator (no grant to anon/authenticated), like field_sales_members.
--
-- New objects     public.field_visit_reviewers, field_sales_internal.is_field_visit_reviewer(),
--                 public.can_review_field_visits() (lets the app show the menu item)
-- Changed objects field_sales_internal.can_review(uuid), public.review_field_visit(uuid,text,text)
--                 (role check only; everything else in review_field_visit is unchanged)
-- No row is changed. Adding the first reviewer is a separate INSERT.
--
-- Re-running is safe: every object is checked against the registry first,
-- and a re-run recreates the same definitions.
-- Rollback: database/rollback/20261128000001_field_visit_staff_reviewers_rollback.sql
-- =====================================================================
BEGIN;

DO $$
BEGIN
  IF to_regprocedure('field_sales_internal.can_review(uuid)') IS NULL
     OR to_regprocedure('public.review_field_visit(uuid,text,text)') IS NULL
     OR to_regclass('public.telecalling_entries') IS NULL THEN
    RAISE EXCEPTION 'Fix stopped: apply the field sales and daily-calling handoff migrations first.';
  END IF;
  IF to_regclass('b2p_migration_internal.object_registry') IS NULL THEN
    RAISE EXCEPTION 'Fix stopped: apply 20261110000001_security_office_roles_only.sql first.';
  END IF;
  IF NOT (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) THEN
    RAISE EXCEPTION 'Fix stopped: run as the database owner role (it must be able to bypass row-level security).';
  END IF;
END $$;

-- Stop if anything this script replaces was changed outside these migrations.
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

-- ---------------------------------------------------------------------
-- 1. The reviewer list.
-- ---------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.field_visit_reviewers (
  user_id  uuid PRIMARY KEY REFERENCES public.app_members(user_id) ON DELETE CASCADE,
  active   boolean NOT NULL DEFAULT true,
  note     text,
  added_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.field_visit_reviewers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.field_visit_reviewers FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------
-- 2. Is the caller an active staff reviewer?
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION field_sales_internal.is_field_visit_reviewer() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(public.current_app_role() = 'staff', false)
     AND EXISTS (SELECT 1 FROM public.field_visit_reviewers r WHERE r.user_id = auth.uid() AND r.active)
$$;

-- ---------------------------------------------------------------------
-- 3. can_review: owner/admin as before, or a staff reviewer - and in every
--    case only for a company the caller belongs to.
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION field_sales_internal.can_review(p_company_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $function$
  SELECT coalesce(
    (coalesce(public.current_app_role() IN ('owner','admin'), false) OR field_sales_internal.is_field_visit_reviewer())
    AND public.can_access_company(p_company_id), false)
$function$;

-- ---------------------------------------------------------------------
-- 4. review_field_visit: only the role check changes. The body below is
--    otherwise identical to 20261112000001_field_visit_daily_calling_handoff.sql.
-- ---------------------------------------------------------------------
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
  IF NOT (coalesce(v_role IN ('owner', 'admin'), false) OR field_sales_internal.is_field_visit_reviewer()) THEN
    RAISE EXCEPTION 'Only the owner, an admin or a field visit reviewer can review field visits' USING ERRCODE = '42501';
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

-- ---------------------------------------------------------------------
-- 5. For the app: may the caller open the Field Visits screen?
-- ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_review_field_visits() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT coalesce(public.current_app_role() IN ('owner','admin'), false) OR field_sales_internal.is_field_visit_reviewer()
$$;

-- ---------------------------------------------------------------------
-- 6. Grants. is_field_visit_reviewer is only ever called from inside the
--    SECURITY DEFINER functions above, so nobody needs EXECUTE on it.
-- ---------------------------------------------------------------------
REVOKE ALL ON FUNCTION
  field_sales_internal.is_field_visit_reviewer(),
  field_sales_internal.can_review(uuid),
  public.review_field_visit(uuid, text, text),
  public.can_review_field_visits()
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  field_sales_internal.can_review(uuid),          -- evaluated by the field_visits_read policy
  public.review_field_visit(uuid, text, text),
  public.can_review_field_visits()
TO authenticated;

-- ---------------------------------------------------------------------
-- 7. Record what was created or changed.
-- ---------------------------------------------------------------------
DO $$
BEGIN
  PERFORM b2p_migration_internal.record_object('field_visit_staff_reviewers', 'table', 'public.field_visit_reviewers');
  PERFORM b2p_migration_internal.record_object('field_visit_staff_reviewers', 'function', 'field_sales_internal.is_field_visit_reviewer()');
  PERFORM b2p_migration_internal.record_object('field_visit_staff_reviewers', 'function', 'field_sales_internal.can_review(uuid)');
  PERFORM b2p_migration_internal.record_object('field_visit_staff_reviewers', 'function', 'public.review_field_visit(uuid,text,text)');
  PERFORM b2p_migration_internal.record_object('field_visit_staff_reviewers', 'function', 'public.can_review_field_visits()');
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

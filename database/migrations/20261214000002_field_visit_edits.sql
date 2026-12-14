-- Salespeople may correct their own pending and approved field visits.
-- Preserve the signature, existing business matching, office review and offline retry behavior.
-- Replaces only the save RPC. No backfill, no table grants and no data changes at installation.
BEGIN;
CREATE OR REPLACE FUNCTION public.save_field_visit(p_visit jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_uid      uuid := auth.uid();
  v_role     text;
  v_email    text;
  v_id       uuid;
  v_company  uuid;
  v_old      public.field_visits%ROWTYPE;
  v_new      public.field_visits%ROWTYPE;
  v_business text; v_phone text; v_phone_norm text; v_location text; v_contact text;
  v_reqs     text[]; v_req_other text; v_budget numeric; v_remarks text;
  v_interest text := nullif(p_visit->>'interest_level', '');
  v_follow   date; v_client_ts timestamptz;
  v_action text;
  v_key text;
  v_kind text := nullif(p_visit->>'visit_kind','');
  v_match text := nullif(p_visit->>'business_key','');
  candidates jsonb;
  existing boolean;
  editing boolean := p_visit ? 'expected_updated_at';
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Sign in to continue' USING ERRCODE = '42501'; END IF;
  v_role := public.current_app_role();
  IF v_role IS NULL THEN RAISE EXCEPTION 'Field visit access denied' USING ERRCODE = '42501'; END IF;
  IF jsonb_typeof(p_visit) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'Invalid field visit'; END IF;

  -- Parse and validate. Anything not read here (status, salesperson, reviewer,
  -- lead, timestamps ...) is ignored no matter what the client sends.
  BEGIN
    v_id        := nullif(p_visit->>'id', '')::uuid;
    v_company   := nullif(p_visit->>'company_id', '')::uuid;
    v_budget    := nullif(btrim(p_visit->>'estimated_budget'), '')::numeric;
    v_follow    := nullif(btrim(p_visit->>'follow_up_date'), '')::date;
    v_client_ts := nullif(btrim(p_visit->>'client_created_at'), '')::timestamptz;
  EXCEPTION WHEN others THEN
    RAISE EXCEPTION 'Invalid field visit';
  END;
  IF v_id IS NULL THEN RAISE EXCEPTION 'Invalid field visit'; END IF;
  -- Postgres would also accept words such as 'tomorrow'; only a plain calendar date is allowed.
  IF v_follow IS NOT NULL AND btrim(p_visit->>'follow_up_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RAISE EXCEPTION 'Invalid field visit';
  END IF;

  v_business  := btrim(coalesce(p_visit->>'business_name', ''));
  v_phone      := btrim(coalesce(p_visit->>'phone', ''));
  v_phone_norm := field_sales_internal.normalize_phone(v_phone);
  v_location   := nullif(btrim(coalesce(p_visit->>'location', '')), '');
  v_contact    := nullif(btrim(coalesce(p_visit->>'contact_person', '')), '');
  v_req_other  := nullif(btrim(coalesce(p_visit->>'requirement_other', '')), '');
  v_remarks    := nullif(btrim(coalesce(p_visit->>'remarks', '')), '');

  IF v_business = '' OR char_length(v_business) > 200 THEN RAISE EXCEPTION 'Business name is required (up to 200 characters)'; END IF;
  IF char_length(v_phone) > 40 OR v_phone_norm !~ '^[0-9]{6,15}$' THEN RAISE EXCEPTION 'A valid phone number is required'; END IF;
  IF char_length(coalesce(v_location, '')) > 300 OR char_length(coalesce(v_contact, '')) > 200
     OR char_length(coalesce(v_req_other, '')) > 300 OR char_length(coalesce(v_remarks, '')) > 2000 THEN
    RAISE EXCEPTION 'One of the text fields is too long';
  END IF;
  IF v_budget IS NOT NULL AND (v_budget < 0 OR v_budget >= 1000000000000) THEN RAISE EXCEPTION 'Estimated budget is out of range'; END IF;

  IF p_visit ? 'requirements' AND jsonb_typeof(p_visit->'requirements') NOT IN ('array', 'null') THEN
    RAISE EXCEPTION 'Requirements must be a list';
  END IF;
  SELECT coalesce(array_agg(DISTINCT r ORDER BY r), '{}') INTO v_reqs
  FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(p_visit->'requirements') = 'array'
                                      THEN p_visit->'requirements' ELSE '[]'::jsonb END) r;
  IF NOT (v_reqs <@ ARRAY[
    'mobile_led_van_advertising','led_wall_display_rental','lookwalker_advertising',
    'vehicle_branding_fleet_wraps','billboard_hoarding_advertising','event_roadshow_marketing',
    'graphic_designing','video_production_4k','event_video_coverage','acrylic_signage_3d',
    'shop_boards_signage','commercial_printing','digital_marketing','whatsapp_bulk_messaging',
    'brand_promotion','corporate_advertising','pr_media_strategy','other',
    'website','billing_software','crm','attendance_software'
  ]::text[]) THEN
    RAISE EXCEPTION 'Unknown requirement category';
  END IF;

  -- Serialise concurrent saves of the same id (including two first-time creates).
  PERFORM pg_advisory_xact_lock(hashtextextended('field_visit:' || v_id::text, 0));
  SELECT * INTO v_old FROM public.field_visits WHERE id = v_id FOR UPDATE;

  existing := FOUND;
  IF editing AND (NOT existing OR v_role <> 'sales') THEN
    RAISE EXCEPTION 'Field visit access denied' USING ERRCODE = '42501';
  END IF;
  IF existing THEN
    -- Existing visit: only its owner, and only while they still have access. The
    -- company comes from the stored row; a different company in the payload is refused.
    IF v_old.salesperson_id IS DISTINCT FROM v_uid OR field_sales_internal.can_submit(v_old.company_id) IS NOT TRUE THEN
      RAISE EXCEPTION 'Field visit access denied' USING ERRCODE = '42501';
    END IF;
    IF v_company IS NOT NULL AND v_company IS DISTINCT FROM v_old.company_id THEN
      RAISE EXCEPTION 'A field visit cannot be moved to another company';
    END IF;
    -- Older clients omit this key. Preserve a previously saved rating.
    IF NOT (p_visit ? 'interest_level') THEN v_interest := v_old.interest_level; END IF;
    -- Legacy retries of initial submissions must never reopen an approval.
    IF v_old.status NOT IN ('submitted', 'needs_correction')
       AND NOT (editing AND v_old.status = 'approved') THEN
      IF editing THEN RAISE EXCEPTION 'This visit is closed and cannot be edited.'; END IF;
      RETURN jsonb_build_object('result', 'locked', 'visit', to_jsonb(v_old));
    END IF;
    v_company := v_old.company_id;
  ELSIF v_company IS NULL OR NOT coalesce(field_sales_internal.can_submit(v_company), false) THEN
    RAISE EXCEPTION 'Field visit access denied' USING ERRCODE = '42501';
  END IF;

  -- Serialize competing field submissions across the two profiles, including offline retries.
  PERFORM pg_advisory_xact_lock(hashtextextended('field_business_match_save',0));
  IF existing AND v_old.business_name=v_business AND v_old.location IS NOT DISTINCT FROM v_location
     AND v_old.phone_normalized=v_phone_norm AND (v_kind IS NULL OR
       (v_kind IS NOT DISTINCT FROM v_old.visit_kind AND v_match IS NOT DISTINCT FROM v_old.business_key)) THEN
    v_key := v_old.business_key;
    v_kind := v_old.visit_kind;
  ELSE
    candidates := public.field_business_matches(v_company,v_id,v_business,v_location,v_phone);
    IF v_kind IN ('contact','revisit') THEN
      IF NOT EXISTS (SELECT FROM jsonb_array_elements(candidates) c WHERE c->>'key'=v_match) THEN
        RAISE EXCEPTION 'Match changed. Reopen this visit and check the business again.';
      END IF;
      IF v_kind='contact' AND v_contact IS NULL THEN RAISE EXCEPTION 'Enter the new contact person.'; END IF;
      v_key := v_match;
    ELSIF v_kind IN ('separate','branch') THEN
      v_key := md5('visit:'||v_id);
    ELSIF v_kind IS NOT NULL OR jsonb_array_length(candidates)>0 THEN
      RAISE EXCEPTION 'Possible existing business. Open this visit online and choose a match or a separate business.';
    ELSE
      v_key := md5('visit:'||v_id);
    END IF;
  END IF;
  IF existing THEN
    IF v_old.status IN ('submitted', 'approved')
       AND v_old.business_key IS NOT DISTINCT FROM v_key
       AND v_old.visit_kind IS NOT DISTINCT FROM v_kind
       AND v_old.business_name = v_business AND v_old.phone = v_phone
       AND v_old.location IS NOT DISTINCT FROM v_location
       AND v_old.contact_person IS NOT DISTINCT FROM v_contact
       AND v_old.requirements = v_reqs
       AND v_old.requirement_other IS NOT DISTINCT FROM v_req_other
       AND v_old.estimated_budget IS NOT DISTINCT FROM v_budget
       AND v_old.interest_level IS NOT DISTINCT FROM v_interest
       AND v_old.remarks IS NOT DISTINCT FROM v_remarks
       AND v_old.follow_up_date IS NOT DISTINCT FROM v_follow THEN
      RETURN jsonb_build_object('result', 'unchanged', 'visit', to_jsonb(v_old));  -- safe retry
    END IF;

    -- Match the version read by the salesperson under the row lock. An identical
    -- retry already returned above, including when the response was lost offline.
    IF editing AND (p_visit->>'expected_updated_at')::timestamptz IS DISTINCT FROM v_old.updated_at THEN
      RAISE EXCEPTION 'The visit changed since you opened it. Check your edits and reopen the latest visit.';
    END IF;
    v_action := CASE WHEN v_old.status IN ('needs_correction', 'approved') THEN 'resubmitted' ELSE 'updated' END;
    UPDATE public.field_visits SET
      business_key = v_key, visit_kind = v_kind, business_name = v_business, phone = v_phone, phone_normalized = v_phone_norm,
      location = v_location, contact_person = v_contact, requirements = v_reqs,
      requirement_other = v_req_other, estimated_budget = v_budget, remarks = v_remarks, interest_level = v_interest,
      -- Review history remains in field_visit_events. The new version has no approval.
      reviewed_at = NULL, reviewed_by = NULL, reviewed_by_email = NULL, review_note = NULL,
      follow_up_date = v_follow, status = 'submitted', updated_at = now()
    WHERE id = v_id RETURNING * INTO v_new;
  ELSE
    IF v_company IS NULL OR NOT coalesce(field_sales_internal.can_submit(v_company), false) THEN
      RAISE EXCEPTION 'Field visit access denied' USING ERRCODE = '42501';
    END IF;
    SELECT u.email INTO v_email FROM auth.users u WHERE u.id = v_uid;
    v_action := 'submitted';
    INSERT INTO public.field_visits (id, business_key, visit_kind, company_id, salesperson_id, salesperson_email, business_name, phone,
      phone_normalized, location, contact_person, requirements, requirement_other, estimated_budget, remarks, interest_level,
      follow_up_date, status, client_created_at)
    VALUES (v_id, v_key, v_kind, v_company, v_uid, coalesce(v_email, ''), v_business, v_phone, v_phone_norm, v_location, v_contact,
      v_reqs, v_req_other, v_budget, v_remarks, v_interest, v_follow, 'submitted', v_client_ts)
    RETURNING * INTO v_new;
  END IF;

  IF v_email IS NULL THEN SELECT u.email INTO v_email FROM auth.users u WHERE u.id = v_uid; END IF;
  INSERT INTO public.field_visit_events (visit_id, company_id, action, from_status, to_status, actor_id, actor_email, actor_role)
  VALUES (v_new.id, v_new.company_id, v_action, v_old.status, v_new.status, v_uid, coalesce(v_email, ''), v_role);

  RETURN jsonb_build_object('result', v_action, 'visit', to_jsonb(v_new));
END $$;

REVOKE ALL ON FUNCTION public.save_field_visit(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_field_visit(jsonb) TO authenticated;
COMMIT;

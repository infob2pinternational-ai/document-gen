-- Nullable metadata only. Legacy business identities are derived at read time.
BEGIN;
SET LOCAL lock_timeout = '4s';
ALTER TABLE public.field_visits
 ADD COLUMN business_key text,
 ADD COLUMN visit_kind text CHECK (visit_kind IN ('contact','revisit','separate','branch')),
 ADD COLUMN calling_reused boolean;

CREATE FUNCTION field_sales_internal.business_text(s text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT regexp_replace(lower(coalesce(s,'')), '[[:space:][:punct:]]+', '', 'g')
$$;
CREATE FUNCTION field_sales_internal.business_name_key(s text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT regexp_replace(field_sales_internal.business_text(s),'((private|pvt)?(limited|ltd)|llp)$','','i')
$$;
-- One insertion, deletion or replacement for longer names, with matching place only.
CREATE FUNCTION field_sales_internal.close_name(a text,b text) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE i int:=1; n int:=least(length(a),length(b));
BEGIN
 IF n<6 OR abs(length(a)-length(b))>1 OR greatest(length(a),length(b))>200 THEN RETURN false; END IF;
 WHILE i<=n AND substr(a,i,1)=substr(b,i,1) LOOP i:=i+1; END LOOP;
 RETURN substr(a,i+(length(a)>=length(b))::int)=substr(b,i+(length(b)>=length(a))::int);
END $$;
REVOKE ALL ON FUNCTION field_sales_internal.business_text(text),field_sales_internal.business_name_key(text),
 field_sales_internal.close_name(text,text) FROM PUBLIC, anon, authenticated;

-- Internal only. A calling row created by approval shares its visit's identity.
CREATE VIEW field_sales_internal.business_sources WITH (security_invoker=true) AS
 SELECT v.company_id,coalesce(v.business_key,md5('visit:'||v.id)) k,v.id visit_id,
 v.business_name nm,v.location place,v.contact_person person,v.phone ph,null::text alt,v.created_at stamp
 FROM public.field_visits v WHERE v.status<>'rejected'
 UNION ALL
 SELECT t.company_id,coalesce(v.business_key,md5('visit:'||v.id),md5('call:'||t.id)),t.field_visit_id,
 t.company_name,t.location,t.contact_person,t.phone,t.other_phone,t.created_at
 FROM public.telecalling_entries t LEFT JOIN public.field_visits v ON v.id=t.field_visit_id AND v.company_id=t.company_id
 UNION ALL
 SELECT l.company_id,md5('lead:'||l.id),null,coalesce(nullif(l.company_name,''),l.customer_name),
 coalesce(nullif(l.location,''),l.address),l.customer_name,l.phone,l.whatsapp_number,l.created_at FROM public.leads l
 UNION ALL
 SELECT c.company_id,md5('customer:'||c.id),null,c.name,coalesce(nullif(c.location,''),c.address),
 null,c.phone,c.whatsapp_number,c.created_at FROM public.customers c WHERE NOT c.archived;
REVOKE ALL ON field_sales_internal.business_sources FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.field_business_matches(p_company uuid,p_visit uuid,p_name text,p_location text,p_phone text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 n text:=field_sales_internal.business_name_key(left(p_name,200));
 loc text:=field_sales_internal.business_text(left(p_location,300));
 tel text:=field_sales_internal.normalize_phone(left(p_phone,40));
 pair constant uuid[]:=ARRAY['45b600ac-f996-413f-a467-a36a798b94a1','5fa77dcb-02a8-43f1-a212-3ce64ec474fd']::uuid[];
 matches jsonb;
BEGIN
 IF auth.uid() IS NULL OR NOT coalesce(field_sales_internal.can_submit(p_company),false) THEN
   RAISE EXCEPTION 'Field visit access denied' USING ERRCODE='42501';
 END IF;
 IF length(n)<2 AND coalesce(length(tel),0)<10 THEN RETURN '[]'; END IF;
 WITH src AS MATERIALIZED (
   SELECT s.*,field_sales_internal.business_name_key(nm) nn,field_sales_internal.business_text(place) ll,
     s.company_id<>p_company remote,
     length(tel)>=10 AND tel IN (field_sales_internal.normalize_phone(ph),field_sales_internal.normalize_phone(alt)) same_phone
   FROM field_sales_internal.business_sources s
   WHERE (s.company_id=p_company OR (p_company=ANY(pair) AND s.company_id=ANY(pair)))
    AND (s.visit_id IS NULL OR s.visit_id<>p_visit)
 ), ranked AS (
   SELECT *, CASE
     WHEN length(n)>=2 AND n=nn AND loc<>'' AND loc=ll THEN 4
     WHEN same_phone THEN 3
     WHEN length(n)>=2 AND n=nn THEN 2
     WHEN length(loc)>=3 AND (loc=ll OR (least(length(loc),length(ll))>=4 AND
       (strpos(loc,ll)>0 OR strpos(ll,loc)>0))) AND field_sales_internal.close_name(n,nn) THEN 1
     ELSE 0 END score FROM src
 ), best AS (
   SELECT DISTINCT ON (remote,k) * FROM ranked WHERE score>0 ORDER BY remote,k,score DESC,stamp DESC
 ), limited AS (
   SELECT *,count(*) OVER(PARTITION BY remote) total,row_number() OVER(PARTITION BY remote ORDER BY score DESC,k) rn
   FROM best
 )
 SELECT coalesce(jsonb_agg(
   CASE WHEN remote THEN jsonb_build_object('remote',true,'key',CASE WHEN total=1 THEN md5(p_company::text||':'||k) END)
   ELSE jsonb_build_object('remote',false,'key',k,'name',CASE WHEN score=3 AND n<>nn THEN 'Existing phone number' ELSE left(nm,200) END,'location',CASE WHEN score<>3 OR n=nn THEN left(place,100) END,
    'reason',CASE score WHEN 4 THEN 'Name and location' WHEN 3 THEN 'Phone number' WHEN 2 THEN 'Business name' ELSE 'Similar name and location' END)
   END ORDER BY remote,score DESC,k),'[]') INTO matches
 FROM limited WHERE rn<=CASE WHEN remote THEN 1 ELSE 8 END;
 RETURN matches;
END $$;

-- Field staff never receive another profile's business details or other people's contact list.
CREATE FUNCTION public.field_business_history(p_visit uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE v public.field_visits%ROWTYPE; result jsonb;
BEGIN
 SELECT * INTO v FROM public.field_visits WHERE id=p_visit;
 IF NOT FOUND OR NOT coalesce(field_sales_internal.can_review(v.company_id),false) THEN
  RAISE EXCEPTION 'Office access required' USING ERRCODE='42501';
 END IF;
 SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.stamp DESC),'[]') INTO result FROM (
  SELECT DISTINCT ON (coalesce(s.visit_id::text,s.k)) s.visit_id,s.nm,s.person,s.ph,s.stamp,
   h.visit_kind,h.status,h.remarks,h.follow_up_date
  FROM field_sales_internal.business_sources s
  LEFT JOIN public.field_visits h ON h.id=s.visit_id AND h.company_id=v.company_id
  WHERE s.company_id=v.company_id AND s.k=coalesce(v.business_key,md5('visit:'||v.id))
  ORDER BY coalesce(s.visit_id::text,s.k),s.stamp ASC
 ) x;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.field_business_matches(uuid,uuid,text,text,text),public.field_business_history(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.field_business_matches(uuid,uuid,text,text,text),public.field_business_history(uuid) TO authenticated;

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
  IF existing THEN
    -- Existing visit: only its owner, and only while they still have access. The
    -- company comes from the stored row; a different company in the payload is refused.
    IF v_old.salesperson_id IS DISTINCT FROM v_uid OR NOT field_sales_internal.can_submit(v_old.company_id) THEN
      RAISE EXCEPTION 'Field visit access denied' USING ERRCODE = '42501';
    END IF;
    IF v_company IS NOT NULL AND v_company IS DISTINCT FROM v_old.company_id THEN
      RAISE EXCEPTION 'A field visit cannot be moved to another company';
    END IF;
    -- Older clients omit this key. Preserve a previously saved rating.
    IF NOT (p_visit ? 'interest_level') THEN v_interest := v_old.interest_level; END IF;
    IF v_old.status NOT IN ('submitted', 'needs_correction') THEN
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
    IF v_old.status = 'submitted'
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

    v_action := CASE WHEN v_old.status = 'needs_correction' THEN 'resubmitted' ELSE 'updated' END;
    UPDATE public.field_visits SET
      business_key = v_key, visit_kind = v_kind, business_name = v_business, phone = v_phone, phone_normalized = v_phone_norm,
      location = v_location, contact_person = v_contact, requirements = v_reqs,
      requirement_other = v_req_other, estimated_budget = v_budget, remarks = v_remarks, interest_level = v_interest,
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

-- Preserve the installed reviewer permissions, event logging and handoff fields.
DO $migration$
DECLARE
 ddl text := pg_get_functiondef('public.review_field_visit(uuid,text,text)'::regprocedure);
 marker text := E'  IF v_target = ''approved'' THEN\n';
BEGIN
 IF strpos(ddl,marker)=0 OR strpos(ddl,'INSERT INTO public.telecalling_entries')=0 THEN
   RAISE EXCEPTION 'Unexpected review function';
 END IF;
 EXECUTE replace(ddl,marker,$reuse$
  IF v_target='approved' THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('field_call:'||v.company_id::text||coalesce(v.business_key,md5('visit:'||v.id)),0));
    SELECT t.id INTO v_entry_id FROM public.telecalling_entries t
    LEFT JOIN public.field_visits origin ON origin.id=t.field_visit_id AND origin.company_id=t.company_id
    WHERE t.company_id=v.company_id
      AND coalesce(origin.business_key,md5('visit:'||origin.id),md5('call:'||t.id))=coalesce(v.business_key,md5('visit:'||v.id))
      AND v.phone_normalized IN (field_sales_internal.normalize_phone(t.phone),field_sales_internal.normalize_phone(t.other_phone))
    ORDER BY t.created_at DESC LIMIT 1;
    IF v_entry_id IS NOT NULL THEN
      UPDATE public.field_visits SET calling_reused=true WHERE id=v.id RETURNING * INTO v;
    END IF;
  END IF;
  IF v_target = 'approved' AND v_entry_id IS NULL THEN
$reuse$);
END $migration$;
NOTIFY pgrst,'reload schema';
COMMIT;

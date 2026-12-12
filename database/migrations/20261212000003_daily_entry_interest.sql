-- Return only the rating for requested call records. Telecallers do not
-- need permission to read the source field visit or its private notes.
CREATE FUNCTION public.daily_entry_interest(p_company uuid, p_entries uuid[])
RETURNS TABLE(entry_id uuid, interest_level text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT t.id, coalesce(recent.interest_level, v.interest_level)
  FROM public.telecalling_entries t
  JOIN public.field_visits v ON v.id = t.field_visit_id AND v.company_id = t.company_id
  LEFT JOIN LATERAL (
    SELECT r.interest_level FROM public.field_visits r
    WHERE r.company_id = t.company_id AND r.calling_reused IS TRUE
      AND r.business_key = coalesce(v.business_key, md5('visit:' || v.id))
      AND r.phone_normalized IN (field_sales_internal.normalize_phone(t.phone),
                                field_sales_internal.normalize_phone(t.other_phone))
      AND r.status IN ('approved','converted') AND r.interest_level IS NOT NULL
      AND r.created_at >= v.created_at
    ORDER BY r.created_at DESC, r.id DESC LIMIT 1
  ) recent ON true
  WHERE auth.uid() IS NOT NULL AND public.can_access_company(p_company)
    AND t.company_id = p_company AND t.id = ANY(p_entries)
    AND v.status IN ('approved','converted');
$$;
REVOKE ALL ON FUNCTION public.daily_entry_interest(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.daily_entry_interest(uuid, uuid[]) TO authenticated;
NOTIFY pgrst, 'reload schema';

-- Share links by document number: /doc/Qt-2026-277 instead of /doc/<uuid>.
-- Owner's decision (2026-12-04): number-only links, accepting that they can
-- be guessed. Only APPROVED documents are ever returned publicly.
-- share_slug = document number with characters unsafe in a URL turned into
-- '-' (INV/1024 -> INV-1024). The same number can exist in both companies,
-- so a clash gets '-2', '-3'; the older document keeps the plain slug.
-- UUID links keep working.

ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS share_slug text;

CREATE OR REPLACE FUNCTION public.document_share_slug_base(p_number text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT nullif(trim(both '-' from regexp_replace(coalesce(p_number, ''), '[^A-Za-z0-9._-]+', '-', 'g')), '')
$$;

CREATE OR REPLACE FUNCTION public.documents_set_share_slug()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE base text; candidate text; n int := 1;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.document_number IS NOT DISTINCT FROM OLD.document_number AND NEW.share_slug IS NOT NULL THEN
    RETURN NEW;
  END IF;
  base := public.document_share_slug_base(NEW.document_number);
  IF base IS NULL THEN NEW.share_slug := NULL; RETURN NEW; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('documents_share_slug:' || base, 0));
  candidate := base;
  WHILE EXISTS (SELECT 1 FROM public.documents WHERE share_slug = candidate AND id <> NEW.id) LOOP
    n := n + 1;
    candidate := base || '-' || n;
  END LOOP;
  NEW.share_slug := candidate;
  RETURN NEW;
END $$;

-- Backfill oldest first so the first document with a number keeps the plain slug.
DO $$
DECLARE r record; base text; candidate text; n int;
BEGIN
  FOR r IN SELECT id, document_number FROM public.documents WHERE share_slug IS NULL ORDER BY created_at, id LOOP
    base := public.document_share_slug_base(r.document_number);
    CONTINUE WHEN base IS NULL;
    candidate := base; n := 1;
    WHILE EXISTS (SELECT 1 FROM public.documents WHERE share_slug = candidate) LOOP
      n := n + 1; candidate := base || '-' || n;
    END LOOP;
    UPDATE public.documents SET share_slug = candidate WHERE id = r.id;
  END LOOP;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS documents_share_slug_unique ON public.documents (share_slug);

DROP TRIGGER IF EXISTS documents_share_slug ON public.documents;
CREATE TRIGGER documents_share_slug BEFORE INSERT OR UPDATE OF document_number, share_slug ON public.documents
  FOR EACH ROW EXECUTE FUNCTION public.documents_set_share_slug();

REVOKE ALL ON FUNCTION public.documents_set_share_slug() FROM PUBLIC, anon, authenticated;

-- Public lookup: by id (as before) or by share slug. Approved documents only.
CREATE OR REPLACE FUNCTION public.get_public_document(p_id uuid DEFAULT NULL::uuid, p_document_number text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_doc documents%ROWTYPE;
  v_items jsonb;
  v_profile jsonb;
BEGIN
  IF p_id IS NOT NULL THEN
    SELECT * INTO v_doc FROM public.documents WHERE id = p_id AND status = 'approved';
  ELSIF nullif(trim(p_document_number), '') IS NOT NULL THEN
    SELECT * INTO v_doc FROM public.documents WHERE share_slug = trim(p_document_number) AND status = 'approved';
  ELSE
    RETURN NULL;
  END IF;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT COALESCE(jsonb_agg(
    jsonb_build_object(
      'id', di.id,
      'description', di.description,
      'quantity', di.quantity,
      'days', di.days,
      'rate', di.rate,
      'unit', di.unit,
      'amount', di.amount,
      'gst_percentage', di.gst_percentage
    ) ORDER BY di.sort_order
  ), '[]'::jsonb)
  INTO v_items
  FROM document_items di
  WHERE di.document_id = v_doc.id;

  SELECT jsonb_build_object(
    'name', p.name,
    'address', p.address,
    'logo_url', p.logo_url,
    'email', p.email,
    'gstin', p.gstin,
    'phone', p.phone,
    'website', p.website,
    'bank_account_no', p.bank_account_no,
    'bank_holder', p.bank_holder,
    'bank_ifsc', p.bank_ifsc,
    'bank_name', p.bank_name,
    'default_terms', p.default_terms,
    'seal_url', p.seal_url, 'currency', p.currency
  )
  INTO v_profile
  FROM profiles p
  WHERE p.id = v_doc.company_id;

  RETURN jsonb_build_object(
    'document', jsonb_build_object(
      'id', v_doc.id,
      'company_id', v_doc.company_id,
      'document_type', v_doc.document_type,
      'document_number', v_doc.document_number,
      'customer_name', v_doc.customer_name,
      'customer_phone', v_doc.customer_phone,
      'customer_address', v_doc.customer_address,
      'customer_gstin', v_doc.customer_gstin,
      'date', v_doc.date,
      'col_name_description', v_doc.col_name_description,
      'col_name_quantity', v_doc.col_name_quantity,
      'col_name_unit', v_doc.col_name_unit,
      'col_name_rate', v_doc.col_name_rate,
      'col_name_amount', v_doc.col_name_amount,
      'subtotal', v_doc.subtotal, 'tax_total', v_doc.tax_total, 'advance', v_doc.advance,
      'discount_total', v_doc.discount_total,
      'notes', v_doc.notes,
      'terms', v_doc.terms,
      'total', v_doc.total,
      'status', v_doc.status
    ),
    'items', v_items,
    'profile', v_profile,
    'comparison', (SELECT options_data FROM public.comparison_document_data WHERE document_id = v_doc.id)
  );
END;
$function$;

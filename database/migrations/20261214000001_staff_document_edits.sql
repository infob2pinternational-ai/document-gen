-- Replace only the document save RPC. No backfill or changes to existing rows.
-- Deploy before the clients. Older clients also pass through the ownership check.
BEGIN;

CREATE OR REPLACE FUNCTION public.save_document_bundle(
  p_document jsonb, p_items jsonb, p_comparison jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  office_role text := public.current_app_role();
  target uuid := (p_document->>'id')::uuid;
  company uuid := (p_document->>'company_id')::uuid;
  previous public.documents%ROWTYPE;
  d public.documents%ROWTYPE;
  allowed jsonb;
  it jsonb;
  item_id uuid;
  saved_ids uuid[] := '{}';
  original_ids uuid[];
BEGIN
  IF actor IS NULL OR coalesce(office_role, '') NOT IN ('owner','admin','staff')
     OR public.can_access_company(company) IS NOT TRUE THEN
    RAISE EXCEPTION 'Company access denied' USING ERRCODE = '42501';
  END IF;
  IF target IS NULL OR company IS NULL OR jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Invalid document payload';
  END IF;

  -- Check the stored creator after serializing both creates and edits for the same UUID.
  PERFORM pg_advisory_xact_lock(hashtextextended(target::text, 0));
  SELECT * INTO previous FROM public.documents WHERE id = target FOR UPDATE;
  IF FOUND THEN
    IF previous.company_id IS DISTINCT FROM company OR
       (office_role = 'staff' AND previous.user_id IS DISTINCT FROM actor) THEN
      RAISE EXCEPTION 'Document edit denied' USING ERRCODE = '42501';
    END IF;
  END IF;
  IF p_document ? 'edit_id' THEN
    IF previous.id IS NULL OR (p_document->>'edit_id')::uuid IS DISTINCT FROM target THEN
      RAISE EXCEPTION 'Document unavailable. Refresh before editing.';
    END IF;
    -- A truncated or stale item list must not remove lines added by another save.
    SELECT array_agg(value::uuid ORDER BY value::uuid) INTO original_ids
      FROM jsonb_array_elements_text(p_document->'original_item_ids');
    IF original_ids IS DISTINCT FROM
       (SELECT array_agg(id ORDER BY id) FROM public.document_items WHERE document_id = target) THEN
      RAISE EXCEPTION 'Document items changed. Refresh before editing.';
    END IF;
  END IF;

  SELECT jsonb_object_agg(key,value) INTO allowed FROM jsonb_each(p_document) WHERE key=ANY(ARRAY[
    'id','company_id','document_type','document_number','sequence_number','customer_id','customer_name',
    'customer_email','customer_phone','customer_address','customer_gstin','date','col_name_description',
    'col_name_quantity','col_name_unit','col_name_rate','col_name_amount','subtotal','tax_total','discount_total',
    'total','advance','notes','terms']);
  d := jsonb_populate_record(previous, allowed);
  IF d.document_number IS NULL OR d.customer_name IS NULL THEN
    RAISE EXCEPTION 'Document details are required';
  END IF;
  IF d.customer_id IS NOT NULL AND NOT EXISTS(
    SELECT 1 FROM public.customers WHERE id=d.customer_id AND company_id=company
  ) THEN RAISE EXCEPTION 'Customer belongs to another company'; END IF;

  IF d.document_type IN ('comparison_quotation','comparison_invoice') THEN
    IF jsonb_typeof(p_comparison->'options') IS DISTINCT FROM 'array'
       OR jsonb_array_length(p_comparison->'options') = 0 THEN
      RAISE EXCEPTION 'Comparison options must be saved with the document';
    END IF;
  ELSIF previous.document_type IN ('comparison_quotation','comparison_invoice') OR jsonb_array_length(p_items)=0 THEN
    RAISE EXCEPTION 'Standard documents require line items and cannot replace comparisons';
  END IF;
  d.status := 'pending_approval';
  d.approved_by_email := NULL;
  d.approved_at := NULL;
  IF previous.id IS NULL THEN
    d.user_id := actor;
    d.created_by_email := (SELECT email FROM auth.users WHERE id=actor);
    d.created_at := now();
    d.date := coalesce(d.date,current_date);
    d.col_name_description := coalesce(d.col_name_description,'Description');
    d.col_name_quantity := coalesce(d.col_name_quantity,'Quantity');
    d.col_name_unit := coalesce(d.col_name_unit,'Unit');
    d.col_name_rate := coalesce(d.col_name_rate,'Rate');
    d.col_name_amount := coalesce(d.col_name_amount,'Amount');
    d.subtotal := coalesce(d.subtotal,0);
    d.tax_total := coalesce(d.tax_total,0);
    d.discount_total := coalesce(d.discount_total,0);
    d.total := coalesce(d.total,0);
    d.advance := coalesce(d.advance,0);
    INSERT INTO public.documents SELECT d.* RETURNING * INTO d;
  ELSE
    UPDATE public.documents SET
      document_type=d.document_type, document_number=d.document_number, sequence_number=d.sequence_number,
      customer_id=d.customer_id, customer_name=d.customer_name, customer_email=d.customer_email,
      customer_phone=d.customer_phone, customer_address=d.customer_address, customer_gstin=d.customer_gstin,
      date=d.date, col_name_description=d.col_name_description, col_name_quantity=d.col_name_quantity,
      col_name_unit=d.col_name_unit, col_name_rate=d.col_name_rate, col_name_amount=d.col_name_amount,
      subtotal=d.subtotal, tax_total=d.tax_total, discount_total=d.discount_total, total=d.total, advance=d.advance,
      notes=d.notes, terms=d.terms, status=d.status, approved_by_email=NULL, approved_at=NULL
    WHERE id=target RETURNING * INTO d;
  END IF;

  -- Keep existing item identities, and never let an item ID move between documents.
  FOR it IN SELECT value FROM jsonb_array_elements(p_items) LOOP
    item_id := coalesce((it->>'id')::uuid,gen_random_uuid());
    IF item_id = ANY(saved_ids) THEN RAISE EXCEPTION 'Duplicate line item'; END IF;
    IF nullif(it->>'service_id','') IS NOT NULL AND NOT EXISTS(
      SELECT 1 FROM public.services WHERE id=(it->>'service_id')::uuid
        AND (company_id=company OR public.can_access_company(company_id))
    ) THEN RAISE EXCEPTION 'Invalid service'; END IF;
    INSERT INTO public.document_items AS line
      (id,document_id,service_id,description,quantity,days,rate,unit,hsn_sac,gst_percentage,amount,sort_order)
    VALUES(item_id,target,nullif(it->>'service_id','')::uuid,it->>'description',
      (it->>'quantity')::numeric,coalesce((it->>'days')::numeric,1),(it->>'rate')::numeric,it->>'unit',it->>'hsn_sac',
      coalesce((it->>'gst_percentage')::numeric,0),(it->>'amount')::numeric,coalesce((it->>'sort_order')::int,0))
    ON CONFLICT(id) DO UPDATE SET
      service_id=excluded.service_id,description=excluded.description,quantity=excluded.quantity,days=excluded.days,
      rate=excluded.rate,unit=excluded.unit,hsn_sac=excluded.hsn_sac,gst_percentage=excluded.gst_percentage,
      amount=excluded.amount,sort_order=excluded.sort_order
    WHERE line.document_id=target;
    IF NOT FOUND THEN RAISE EXCEPTION 'Invalid line item'; END IF;
    saved_ids := array_append(saved_ids, item_id);
  END LOOP;
  IF d.document_type IN ('comparison_quotation','comparison_invoice') THEN
    INSERT INTO public.comparison_document_data(document_id,options_data) VALUES(target,p_comparison)
      ON CONFLICT(document_id) DO UPDATE SET options_data=excluded.options_data;
  ELSIF previous.id IS NOT NULL THEN
    -- Only remove lines explicitly omitted from this document's edited set.
    DELETE FROM public.document_items WHERE document_id=target AND NOT (id=ANY(saved_ids))
      AND (NOT (p_document ? 'edit_id') OR id=ANY(original_ids));
  END IF;
  RETURN to_jsonb(d);
END $$;

REVOKE ALL ON FUNCTION public.save_document_bundle(jsonb,jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_document_bundle(jsonb,jsonb,jsonb) TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.documents, public.document_items, public.comparison_document_data
  FROM PUBLIC, anon, authenticated;
COMMIT;

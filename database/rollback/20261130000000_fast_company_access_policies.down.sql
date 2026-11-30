-- Undo 20261130000000_fast_company_access_policies.sql: restores each policy exactly as it was in
-- production on 2026-11-30 (captured from pg_policies before the change). The helper function
-- public.member_company_ids() is dropped at the end because nothing else uses it.
begin;
alter policy office_read on public.approver_devices using (can_access_company(company_id));
alter policy office_write on public.approver_devices using ((can_access_company(company_id) AND (current_app_role() = ANY (ARRAY['owner'::text, 'admin'::text])))) with check ((can_access_company(company_id) AND (current_app_role() = ANY (ARRAY['owner'::text, 'admin'::text]))));
alter policy office_read on public.comparison_document_data using ((EXISTS ( SELECT 1
   FROM documents d
  WHERE ((d.id = comparison_document_data.document_id) AND can_access_company(d.company_id)))));
alter policy office_read on public.comparison_templates using (can_access_company(company_id));
alter policy office_write on public.comparison_templates using (can_access_company(company_id)) with check (can_access_company(company_id));
alter policy office_read on public.crm_quotations using (can_access_company(company_id));
alter policy office_write on public.crm_quotations using (can_access_company(company_id)) with check (can_access_company(company_id));
alter policy office_read on public.customers using (can_access_company(company_id));
alter policy office_write on public.customers using (can_access_company(company_id)) with check (can_access_company(company_id));
alter policy office_read on public.document_items using ((EXISTS ( SELECT 1
   FROM documents d
  WHERE ((d.id = document_items.document_id) AND can_access_company(d.company_id)))));
alter policy office_read on public.documents using (can_access_company(company_id));
alter policy office_read on public.follow_ups using (can_access_company(company_id));
alter policy office_write on public.follow_ups using (can_access_company(company_id)) with check (can_access_company(company_id));
alter policy office_read on public.lead_activities using (can_access_company(company_id));
alter policy office_write on public.lead_activities using (can_access_company(company_id)) with check (can_access_company(company_id));
alter policy office_read on public.leads using (can_access_company(company_id));
alter policy office_write on public.leads using (can_access_company(company_id)) with check (can_access_company(company_id));
alter policy office_read on public.profiles using (can_access_company(id));
alter policy office_read on public.services using (can_access_company(company_id));
alter policy office_write on public.services using (can_access_company(company_id)) with check (can_access_company(company_id));
alter policy telecalling_read on public.telecalling_entries using (can_access_company(company_id));
alter policy telecalling_write on public.telecalling_entries using (can_access_company(company_id)) with check (can_access_company(company_id));
alter policy telecalling_sync_read on public.telecalling_google_sync_queue using (can_access_company(company_id));
alter policy telecalling_sync_write on public.telecalling_google_sync_queue using (can_access_company(company_id)) with check (can_access_company(company_id));
alter policy whatsapp_rls_conversations_company on public.whatsapp_conversations using (((company_id IS NOT NULL) AND can_access_company(company_id))) with check (((company_id IS NOT NULL) AND can_access_company(company_id)));
alter policy whatsapp_rls_messages_company on public.whatsapp_messages using (((company_id IS NOT NULL) AND can_access_company(company_id) AND (EXISTS ( SELECT 1
   FROM whatsapp_conversations c
  WHERE ((c.id = whatsapp_messages.conversation_id) AND (c.company_id = whatsapp_messages.company_id)))))) with check (((company_id IS NOT NULL) AND can_access_company(company_id) AND (EXISTS ( SELECT 1
   FROM whatsapp_conversations c
  WHERE ((c.id = whatsapp_messages.conversation_id) AND (c.company_id = whatsapp_messages.company_id))))));
alter policy whatsapp_rls_templates_company on public.whatsapp_templates using (((company_id IS NOT NULL) AND can_access_company(company_id))) with check (((company_id IS NOT NULL) AND can_access_company(company_id)));
drop function if exists public.member_company_ids();
commit;

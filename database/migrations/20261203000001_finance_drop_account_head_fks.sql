-- Applied to production Supabase on 2026-12-03, after the Phase 4.1-4.8
-- finance tables were installed there (the old, empty finance tables were
-- dropped first).
--
-- The chart of accounts (account_groups / account_heads) is a template that
-- financeService.ts keeps in the browser (DEFAULT_ACCOUNT_HEADS, ids such as
-- 'ah-1001'). It is not written to the database unless someone edits a head,
-- and the same template ids are shared by every company profile, so they
-- cannot be stored once per company under a global primary key. Foreign keys
-- from transaction tables to account_heads therefore rejected every receipt,
-- expense and payment ("violates foreign key constraint
-- customer_receipts_bank_cash_account_id_fkey"). The account id columns stay
-- as plain TEXT; the app validates them against its own chart.

ALTER TABLE account_groups DROP CONSTRAINT IF EXISTS account_groups_parent_group_id_fkey;
ALTER TABLE account_heads DROP CONSTRAINT IF EXISTS account_heads_group_id_fkey;
ALTER TABLE bank_accounts DROP CONSTRAINT IF EXISTS bank_accounts_account_head_id_fkey;
ALTER TABLE customer_receipts DROP CONSTRAINT IF EXISTS customer_receipts_bank_cash_account_id_fkey;
ALTER TABLE expenses DROP CONSTRAINT IF EXISTS expenses_bank_cash_account_id_fkey;
ALTER TABLE financial_year_closures DROP CONSTRAINT IF EXISTS financial_year_closures_retained_earnings_head_id_fkey;
ALTER TABLE journal_lines DROP CONSTRAINT IF EXISTS journal_lines_account_id_fkey;
ALTER TABLE purchase_bill_items DROP CONSTRAINT IF EXISTS purchase_bill_items_account_id_fkey;
ALTER TABLE supplier_payments DROP CONSTRAINT IF EXISTS supplier_payments_bank_cash_account_id_fkey;

import { supabase } from './db';
import { financeService } from './financeService';
import type { Lead, LeadActivity, Booking, Resource, CrmQuotation, Document, PaymentReceived, FollowUp } from '../types';

// Use the signed-in client's permissions, with a stable order across API pages.
async function readRows<T>(table: string, companyId: string, columns = '*'): Promise<T[]> {
  if (!supabase || !companyId) throw new Error('Select a company and connect to the CRM');
  const rows: T[] = [];
  for (;;) {
    let query = supabase.from(table).select(columns, { count: 'exact' });
    query = table === 'resources'
      ? query.or('company_id.is.null,company_id.eq.' + companyId)
      : query.eq('company_id', companyId);
    const {data, error, count} = await query.order('id').range(rows.length, rows.length + 499);
    if (error || !data || count == null) throw error || new Error('Incomplete dashboard data');
    rows.push(...(data as unknown as T[]));
    if (rows.length === count) return rows;
    if (!data.length || rows.length > count) throw new Error('Dashboard data changed during refresh');
  }
}

export async function dashboardSnapshot(companyId: string) {
  const [leads, quotations, followUpRows, bookings, resources, payments, documents, activities] = await Promise.all([
    readRows<Lead>('leads', companyId, 'id,company_id,customer_name,service_required,assigned_telecaller_email,status,created_at,updated_at,lead_number,phone,company_name'),
    readRows<CrmQuotation>('crm_quotations', companyId),
    readRows<FollowUp & { follow_up_date: string; follow_up_time: string }>('follow_ups', companyId),
    readRows<Booking>('bookings', companyId),
    readRows<Resource>('resources', companyId),
    readRows<PaymentReceived>('customer_receipts', companyId, 'id,company_id,document_id,document_number,amount,allocations,payment_date,created_at,customer_name,payment_mode,reference_number,created_by_email'),
    readRows<Document>('documents', companyId, 'id,company_id,document_number,customer_name,document_type,status,total,date'),
    readRows<LeadActivity & {type: string; performed_by: string}>('lead_activities', companyId, 'id,company_id,lead_id,type,performed_by,created_at')
  ]);
  const followUps = followUpRows.map(f => ({
    ...f, due_date: f.follow_up_date, due_time: f.follow_up_time || '10:00',
    status: (f.status || 'pending').toUpperCase() as FollowUp['status']
  })).sort((a,b) => (a.due_date || '').localeCompare(b.due_date || ''));
  const invoices = await financeService.getSalesInvoices(companyId, {documents, payments});
  return {
    leads, quotations, followUps, bookings, resources, payments, documents,
    activities: activities.map(a => ({...a, action: a.type, user_email: a.performed_by})),
    outstandingReceivables: invoices.reduce((sum, inv) => sum + inv.balance_amount, 0),
    updated: new Date().toLocaleString('en-IN', {timeZone:'Asia/Kolkata'})
  };
}

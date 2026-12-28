import { supabase } from '../storage';
import { buildRows, requestMoney } from './calc';

// Financial data access — owner only. The browser bundle holds no figures:
// every row comes from the fin_* tables, whose RLS answers only to Tariq's
// Supabase Auth session (supabase_migration_v6_financial.sql).

// Asks the database who is signed in. The menu item and the page exist only
// after it answers yes, so a tampered browser session shows nothing at all.
export const isFinanceOwner = async () => {
  const { data: s } = await supabase.auth.getSession();
  if (!s?.session) return false;
  const { data, error } = await supabase.rpc('is_finance_owner');
  return !error && data === true;
};

const PAGE = 1000;
const TABLES = { invoice: 'fin_invoices', job: 'fin_jobs', payment: 'fin_payments', vendor_item: 'fin_vendor_items' };
const fail = (error) => {
  if (error.code === '23505') throw new Error('That number already exists.');
  if (error.code === '42501' || error.code === 'PGRST301') throw new Error('Your secure session has expired. Log out and sign in again.');
  throw new Error(error.message || 'Something went wrong.');
};

async function all(table, columns, order, filter = q => q) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await filter(supabase.from(table).select(columns)).order(order).order('id').range(from, from + PAGE - 1);
    if (error) fail(error);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

// request id → { amount, received, paymentStatus }, from the tracker.
export const loadRequestMoney = async () => {
  const [invoices, jobs, payments] = await Promise.all([
    all('fin_invoices', '*', 'created_at'), all('fin_jobs', '*', 'created_at'), all('fin_payments', '*', 'created_at')]);
  return requestMoney(buildRows({ invoices, jobs, payments }));
};

export const supabaseStore = {
  async load() {
    const { data } = await supabase.auth.getSession();
    if (!data?.session) throw new Error('Your secure session has expired. Log out and sign in again.');
    const [invoices, jobs, payments, requests, log, vendor_items, legacy] = await Promise.all([
      all('fin_invoices', '*', 'created_at'),
      all('fin_jobs', '*', 'created_at'),
      all('fin_payments', '*', 'created_at'),
      // Read-only, and never the photo columns (they are megabytes each).
      all('requests', 'id,created_at,status,branch_number,ticket_number,problem_description,invoice_amount', 'created_at'),
      all('activity_log', 'id,request_id,detail,created_at', 'created_at', q => q.eq('action', 'status_changed').like('detail', '%→ Completed')),
      all('fin_vendor_items', '*', 'created_at'),
      // Amounts once typed on the request itself, only a matching hint for the Excel import. They move to
      // this owner-only table with migration v14; until it exists, the request's own column is used.
      supabase.from('fin_request_legacy').select('request_id,invoice_amount').then(({ data, error }) => new Map((error ? [] : data).map(l => [l.request_id, l.invoice_amount]))),
    ]);
    // Closing date = the last time the request was set to Completed (Riyadh day). Older requests may have none.
    const closed = new Map(log.map(a => [a.request_id, new Date(new Date(a.created_at).getTime() + 3 * 36e5).toISOString().slice(0, 10)]));
    return { invoices, jobs, payments, vendor_items, requests: requests.map(q => ({ ...q, invoice_amount: legacy.get(q.id) ?? q.invoice_amount, closed_on: q.status === 'completed' ? closed.get(q.id) || null : null })) };
  },
  async insert(kind, row) {
    const { data, error } = await supabase.from(TABLES[kind]).insert(row).select().single();
    if (error) fail(error);
    return data;
  },
  async update(kind, id, patch) {
    const { data, error } = await supabase.from(TABLES[kind]).update(patch).eq('id', id).select().single();
    if (error) fail(error);
    return data;
  },
  async remove(kind, id) {
    const { error } = await supabase.from(TABLES[kind]).delete().eq('id', id);
    if (error) fail(error);
  },
  async setStatus(plan) {
    const { error } = await supabase.rpc('fin_set_status', { p: plan });
    if (error) fail(error);
  },
  async importAll(payload) {
    const { data, error } = await supabase.rpc('fin_import', { p: payload });
    if (error) fail(error);
    return data;
  },
};

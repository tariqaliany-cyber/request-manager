-- Migration v7: Financial Tracker shows one row per job, like the workbook.
-- Jobs sharing an invoice number can each have their own due date and red mark.
-- Additive only. NULL = use the invoice's value.
begin;
alter table public.fin_jobs add column if not exists due_date date;
alter table public.fin_jobs add column if not exists red_flag boolean;

-- Rows already imported: restore what the workbook had on that row.
update public.fin_jobs j set
  due_date = case when j.source->>'due' ~ '^\d{4}-\d\d-\d\d$' then (j.source->>'due')::date end,
  red_flag = (j.source->>'red')::boolean
where j.source is not null
  and (select count(*) from public.fin_jobs k where k.invoice_id = j.invoice_id) > 1;

create or replace function public.fin_import(p jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare ni int; nj int; np int;
begin
  if not public.is_finance_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  insert into public.fin_invoices (id, invoice_no, amount, due_date, red_flag, notes)
    select id, invoice_no, amount, due_date, coalesce(red_flag,false), notes
    from jsonb_populate_recordset(null::public.fin_invoices, p->'invoices');
  get diagnostics ni = row_count;
  insert into public.fin_jobs (id, seq, invoice_id, request_id, branch_number, request_date, completion_date, job_status,
      vendor, report_number, vendor_cost, vendor_cost_vat, amount, due_date, red_flag, notes, import_key, source)
    select id, seq, invoice_id, request_id, branch_number, request_date, completion_date, job_status,
      vendor, report_number, vendor_cost, coalesce(vendor_cost_vat,'included'), amount, due_date, red_flag, notes, import_key, source
    from jsonb_populate_recordset(null::public.fin_jobs, p->'jobs');
  get diagnostics nj = row_count;
  insert into public.fin_payments (id, invoice_id, amount, paid_on, notes, import_key)
    select id, invoice_id, amount, paid_on, notes, import_key
    from jsonb_populate_recordset(null::public.fin_payments, p->'payments');
  get diagnostics np = row_count;
  return jsonb_build_object('invoices', ni, 'jobs', nj, 'payments', np);
end $$;
commit;

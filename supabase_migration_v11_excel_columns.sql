-- Migration v11: the workbook's Work Receiving and Signed columns.
begin;
alter table public.fin_jobs add column if not exists work_receiving text;
alter table public.fin_jobs add column if not exists signed text;
-- Rows already imported: bring back what the workbook has in those columns
update public.fin_jobs set
  work_receiving = nullif(btrim(source->>'work_receiving'), ''),
  signed = nullif(btrim(source->>'signed'), ''),
  notes = case when notes = 'FREE' then null else notes end,
  due_date = case when invoice_id is null and due_date is null and source->>'due' ~ '^\d{4}-\d\d-\d\d$' then (source->>'due')::date else due_date end
where source is not null;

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
      vendor, report_number, vendor_cost, vendor_cost_vat, amount, due_date, red_flag, work_receiving, signed, notes, import_key, source)
    select id, seq, invoice_id, request_id, branch_number, request_date, completion_date, job_status,
      vendor, report_number, vendor_cost, coalesce(vendor_cost_vat,'included'), amount, due_date, red_flag, work_receiving, signed, notes, import_key, source
    from jsonb_populate_recordset(null::public.fin_jobs, p->'jobs');
  get diagnostics nj = row_count;
  insert into public.fin_payments (id, invoice_id, amount, paid_on, notes, import_key)
    select id, invoice_id, amount, paid_on, notes, import_key
    from jsonb_populate_recordset(null::public.fin_payments, p->'payments');
  get diagnostics np = row_count;
  return jsonb_build_object('invoices', ni, 'jobs', nj, 'payments', np);
end $$;
commit;

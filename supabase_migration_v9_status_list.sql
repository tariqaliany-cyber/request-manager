-- Migration v9: choose the payment status from a list.
-- Money stays the source of truth: Paid / Partially Paid record or remove payments,
-- the three "Awaiting" steps are remembered on the row.
begin;
alter table public.fin_payments add column if not exists job_id uuid references public.fin_jobs(id) on delete set null;
create index if not exists fin_payments_job_idx on public.fin_payments(job_id);
alter table public.fin_jobs add column if not exists status_manual text
  check (status_manual in ('awaiting_pr','awaiting_po','awaiting_payment','paid'));   -- 'paid' only matters on a zero-amount row

-- Entering or clearing a PR/PO number lets the status follow the numbers again
create or replace function public.fin_clear_manual() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.pr_number is distinct from old.pr_number or new.po_number is distinct from old.po_number then
    update public.fin_jobs set status_manual = null where invoice_id = new.id and status_manual is not null;
  end if;
  return new;
end $$;
revoke all on function public.fin_clear_manual() from public, anon, authenticated;
drop trigger if exists fin_invoices_manual on public.fin_invoices;
create trigger fin_invoices_manual after update on public.fin_invoices for each row execute function public.fin_clear_manual();

-- All-or-nothing: swap payments and set the row's step together. Runs as the caller, so RLS applies.
create or replace function public.fin_set_status(p jsonb) returns void
language plpgsql security invoker set search_path = '' as $$
declare want int; got int;
begin
  if not public.is_finance_owner() then raise exception 'not allowed' using errcode = '42501'; end if;
  want := jsonb_array_length(p->'remove');
  delete from public.fin_payments where id in (select x::uuid from jsonb_array_elements_text(p->'remove') x);
  get diagnostics got = row_count;
  if got <> want then raise exception 'The payments changed meanwhile. Refresh and try again.'; end if;
  insert into public.fin_payments (invoice_id, job_id, amount, paid_on, reference, notes, import_key)
    select invoice_id, job_id, amount, paid_on, reference, notes, import_key
    from jsonb_populate_recordset(null::public.fin_payments, p->'add');
  update public.fin_jobs set status_manual = p->>'manual' where id = (p->>'job_id')::uuid;
  if not found then raise exception 'Row not found. Refresh and try again.'; end if;
end $$;
revoke all on function public.fin_set_status(jsonb) from public, anon;
grant execute on function public.fin_set_status(jsonb) to authenticated;
commit;
